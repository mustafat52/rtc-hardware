-- RTC Hardware upgrade 0004: shop-wide low-stock threshold + category delete
-- Run ONCE only if an earlier 0001 was already run on this Supabase project.
-- Fresh project: skip this — run the current 0001 only (it already
-- includes everything below). Safe to re-run.
--
-- 1) Low stock is now one shop-wide threshold (Settings, owner only,
--    default 10): a product is low when stock <= threshold. The
--    per-product low_stock_qty column stays for compatibility but
--    nothing reads it; Add/Edit Product no longer asks for it.
-- 2) delete_category can move products to another category first,
--    atomically, instead of refusing. Owner only (require_owner).

insert into public.shop_settings (id) values (1) on conflict (id) do nothing;

-- Keep the legacy column in sync with the threshold so no stale
-- per-product value can ever drive an alert again.
update public.products
set low_stock_qty = (select default_low_stock
                     from public.shop_settings where id = 1)
where low_stock_qty is distinct from
      (select default_low_stock from public.shop_settings where id = 1);

-- Nobody edits the legacy column directly any more.
revoke update (low_stock_qty) on public.products from authenticated;

-- create_product: p_low_stock_qty becomes optional and is ignored.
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

  insert into public.categories (name, created_by)
  values (coalesce(nullif(trim(p_category), ''), 'Asian paints'), v_me.id)
  on conflict do nothing;

  insert into public.products
    (name, code, category, brand, unit, selling_price, stock, low_stock_qty, created_by)
  values
    (trim(p_name), coalesce(trim(p_code), ''), coalesce(nullif(trim(p_category), ''), 'Asian paints'),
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

-- delete_category: optional move-to category, atomic, owner only.
-- Drop the old one-argument version so calls are never ambiguous.
drop function if exists public.delete_category(text);
create or replace function public.delete_category(
  p_name text, p_move_to text default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_used int;
  v_target text := trim(coalesce(p_move_to, ''));
  v_categories int;
begin
  perform public.require_owner();
  select count(*) into v_categories from public.categories;
  if v_categories <= 1 then
    raise exception 'Keep at least one category — products need a category.';
  end if;
  select count(*) into v_used from public.products
  where lower(category) = lower(p_name);
  if v_used > 0 then
    if v_target = '' then
      raise exception 'Cannot delete: % product(s) use this category. Choose another category to move them to.',
        v_used;
    end if;
    if lower(v_target) = lower(p_name) then
      raise exception 'Choose a different category to move the products to.';
    end if;
    if not exists (select 1 from public.categories
                   where lower(name) = lower(v_target)) then
      raise exception 'That category does not exist. Choose one from the list.';
    end if;
    -- Atomic: move every product (archived included), then delete.
    update public.products
    set category = (select name from public.categories
                    where lower(name) = lower(v_target) limit 1),
        updated_at = now()
    where lower(category) = lower(p_name);
  end if;
  delete from public.categories where lower(name) = lower(p_name);
end;
$$;

revoke all on function public.delete_category(text,text) from public, anon;
grant execute on function public.delete_category(text,text) to authenticated;

-- Verify: threshold (default 10), categories with product counts.
select default_low_stock as low_stock_threshold
from public.shop_settings where id = 1;
select c.name as category, count(p.id) as products
from public.categories c
left join public.products p on lower(p.category) = lower(c.name)
group by c.name, c.sort_order
order by c.sort_order, c.name;
