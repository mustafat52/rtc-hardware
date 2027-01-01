-- RTC Hardware upgrade 0007: employee Add Product opening stock price
-- Run ONCE only if an earlier 0001 was already run on this Supabase
-- project (order: 0003 -> 0004 -> 0005 -> 0006 -> 0007). Fresh
-- project: skip this — run the current 0001 only (it already
-- includes everything below). Safe to re-run.
--
-- Mustafa 1 Jan 2027: "in the employee side, inside add product
-- opening stock price per piece field is missing add that".
-- Before, create_product silently zeroed the opening cost when the
-- employee added a product, so owner average cost / stock value
-- started at 0 for employee-added products. Now the price the
-- employee types is stored in the owner-only product_costs table
-- exactly like an owner-added product. Reading cost back is
-- unchanged: product_costs stays owner-only, so the employee still
-- cannot see average cost, profit or stock value anywhere.
-- Existing products are not changed.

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
  -- Opening stock price per piece is entered by whoever adds the
  -- product (owner or employee) and stored in the owner-only
  -- product_costs table. The employee can write it here on create
  -- but still cannot read average cost / profit / stock value back.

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

revoke all on function public.create_product(text,text,text,text,text,numeric,numeric,numeric,numeric,uuid) from public, anon;
grant execute on function public.create_product(text,text,text,text,text,numeric,numeric,numeric,numeric,uuid) to authenticated;

-- Verify: cost tables are still owner-only (both should be true).
select
  (select relrowsecurity from pg_class where oid = 'public.product_costs'::regclass) as product_costs_rls_on,
  exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'product_costs'
      and policyname = 'product_costs_owner'
  ) as product_costs_owner_policy;
