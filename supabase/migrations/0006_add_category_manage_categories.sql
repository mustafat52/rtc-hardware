-- RTC Hardware upgrade 0006: add category lives in Manage Categories
-- Run ONCE only if an earlier 0001 was already run on this Supabase
-- project (order: 0003 -> 0004 -> 0005 -> 0006). Fresh project: skip
-- this — run the current 0001 only (it already includes everything
-- below). Safe to re-run.
--
-- Mustafa 1 Jan 2027: "here itself give the add category option too,
-- remove it from add product page" (Manage Categories dialog).
-- 1) create_category is now OWNER-ONLY (before, any active login —
--    including the employee — could call it). Duplicate names
--    (any case) are rejected with a plain message; new categories
--    append after the existing ones (sort_order).
-- 2) Adding/editing a product can no longer create a category:
--    create_product and the products trigger reject a category name
--    that does not already exist instead of auto-creating it.
--    Blank category falls back to the first existing category.
-- Owner CSV catalogue import and owner backup restore still create
-- categories named in the sheet/backup (both are owner-only already).
-- Existing categories and products are not changed.

-- Categories are created only by the owner in Manage Categories
-- (create_category RPC), the owner's CSV catalogue import, or backup
-- restore. A product insert/edit must name an EXISTING category:
-- an unknown name is rejected here, never auto-created, so the
-- employee side cannot invent categories through Add/Edit Product
-- or a direct table update. Blank falls back to the first category.
create or replace function public.ensure_product_category()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_category text;
begin
  new.code := trim(coalesce(new.code, ''));
  new.name := trim(new.name);
  new.brand := trim(coalesce(new.brand, ''));
  new.unit := coalesce(nullif(trim(new.unit), ''), 'pcs');
  if trim(coalesce(new.category, '')) = '' then
    select name into v_category from public.categories
    order by sort_order, name limit 1;
    if v_category is null then
      raise exception 'No categories yet. Ask the owner to add a category in Manage Categories.';
    end if;
  else
    select name into v_category from public.categories
    where lower(name) = lower(trim(new.category)) limit 1;
    if v_category is null then
      raise exception 'Category "%" does not exist. Choose one from the list, or ask the owner to add it in Manage Categories.', trim(new.category);
    end if;
  end if;
  new.category := v_category;
  return new;
end;
$$;

create or replace function public.create_product(
  p_name text, p_code text, p_category text, p_brand text, p_unit text,
  p_selling_price numeric, p_opening_stock numeric, p_opening_cost numeric,
  p_low_stock_qty numeric default null, p_request_id uuid default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_id uuid;
  v_category text;
  v_cost numeric := coalesce(p_opening_cost, 0);
  v_movement uuid;
  v_payload jsonb := jsonb_build_object(
    'name', p_name, 'code', p_code, 'category', p_category,
    'brand', p_brand, 'unit', p_unit, 'sellingPrice', p_selling_price,
    'openingStock', p_opening_stock, 'openingCost', p_opening_cost);
  v_existing jsonb;
begin
  v_me := public.require_active();
  v_existing := public.idempotency_lookup(p_request_id, 'create_product', v_payload);
  if v_existing is not null then return (v_existing->>'id')::uuid; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then
    raise exception 'Product name is required';
  end if;
  if coalesce(p_selling_price, 0) <= 0 then
    raise exception 'Selling price must be more than 0';
  end if;
  if coalesce(p_opening_stock, 0) < 0 or v_cost < 0 then
    raise exception 'Stock and cost cannot be negative';
  end if;
  -- p_low_stock_qty is accepted for old clients but ignored: the
  -- shop-wide Settings threshold applies to every product.
  if trim(coalesce(p_code, '')) <> '' and exists (
    select 1 from public.products
    where lower(trim(code)) = lower(trim(p_code))
  ) then
    raise exception 'Product code % is already used by another product. Use a different code.', trim(p_code);
  end if;
  -- Employees never set cost data, even if the client sends it.
  if v_me.role <> 'owner' then v_cost := 0; end if;

  -- Existing categories only (see ensure_product_category trigger):
  -- Add Product picks from the list; it never creates a category.
  if trim(coalesce(p_category, '')) = '' then
    select name into v_category from public.categories
    order by sort_order, name limit 1;
    if v_category is null then
      raise exception 'No categories yet. Ask the owner to add a category in Manage Categories.';
    end if;
  else
    select name into v_category from public.categories
    where lower(name) = lower(trim(p_category)) limit 1;
    if v_category is null then
      raise exception 'Category "%" does not exist. Choose one from the list, or ask the owner to add it in Manage Categories.', trim(p_category);
    end if;
  end if;

  insert into public.products
    (name, code, category, brand, unit, selling_price, stock, low_stock_qty, created_by)
  values
    (trim(p_name), coalesce(trim(p_code), ''), v_category,
     coalesce(trim(p_brand), ''), coalesce(nullif(trim(p_unit), ''), 'pcs'),
     coalesce(p_selling_price, 0), coalesce(p_opening_stock, 0),
     (select default_low_stock from public.shop_settings where id = 1), v_me.id)
  returning id into v_id;

  insert into public.product_costs (product_id, opening_stock, opening_cost, avg_cost)
  values (v_id, coalesce(p_opening_stock, 0), v_cost,
          case when coalesce(p_opening_stock, 0) > 0 then v_cost else 0 end);

  if coalesce(p_opening_stock, 0) <> 0 then
    insert into public.stock_movements
      (product_id, date, type, qty, ref, note, balance_after, created_by)
    values (v_id, current_date, 'opening', p_opening_stock, 'Opening stock', '',
            p_opening_stock, v_me.id)
    returning id into v_movement;
    insert into public.movement_rates (movement_id, rate) values (v_movement, v_cost);
  end if;
  perform public.idempotency_store(
    p_request_id, 'create_product', v_payload,
    jsonb_build_object('id', v_id), v_me.id);
  return v_id;
end;
$$;

create or replace function public.create_category(p_name text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_name text := trim(coalesce(p_name, ''));
  v_existing text;
begin
  -- Owner only: categories are added in Manage Categories.
  v_me := public.require_owner();
  if v_name = '' then raise exception 'Enter a category name'; end if;
  select name into v_existing from public.categories
  where lower(name) = lower(v_name) limit 1;
  if v_existing is not null then
    raise exception 'A category with this name already exists';
  end if;
  insert into public.categories (name, sort_order, created_by) values (v_name, (select coalesce(max(sort_order), 0) + 1 from public.categories), v_me.id)
  on conflict do nothing;
  select name into v_existing from public.categories
  where lower(name) = lower(v_name) limit 1;
  return coalesce(v_existing, v_name);
end;
$$;

-- Verify: categories in display order with product counts.
select c.sort_order, c.name,
       count(p.id) as products
from public.categories c
left join public.products p on lower(p.category) = lower(c.name)
group by c.sort_order, c.name
order by c.sort_order, c.name;
