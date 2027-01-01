-- RTC Hardware upgrade 0008: edit opening stock price per piece
-- Run ONCE only if an earlier 0001 was already run on this Supabase
-- project (order: 0003 -> 0004 -> 0005 -> 0006 -> 0007 -> 0008).
-- Fresh project: skip this — run the current 0001 only (it already
-- includes everything below). Safe to re-run.
--
-- Mustafa 1 Jan 2027: "he also needs an option to edit the opening
-- stock price per piece too" (owner, Edit Product). Adds the
-- owner-only update_opening_cost RPC: changing the opening price
-- recomputes average purchase price from opening stock plus all
-- active purchases, so stock value follows. Past orders keep their
-- cost snapshots — old profit is not rewritten. The employee login
-- is rejected inside the RPC and still cannot read product_costs.
-- Existing products are not changed by running this script.

-- Owner correction of the opening stock price per piece (Edit Product,
-- owner only). Average is recomputed from the opening baseline plus
-- every active purchase:
--   (openingQty x newOpeningPrice + sum(purchase qty x rate))
--   / (openingQty + sum(purchase qty))
-- Sales and stock adjustments do not enter the formula, and past
-- orders keep their sale_item_costs snapshots, so old profit figures
-- are never rewritten. With no purchases the average is simply the
-- new opening price. Stock qty is untouched; stock value follows
-- from current stock x new average. An unchanged price is a no-op
-- (average is NOT recomputed), so plain name/price edits never move
-- the average. The audit movement carries qty 0 and no amounts in
-- its note; the new price rides in movement_rates (owner-only), so
-- the employee never sees the amount.
create or replace function public.update_opening_cost(
  p_product_id uuid, p_opening_cost numeric
) returns numeric
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_product public.products;
  v_cost public.product_costs;
  v_new_cost numeric := round(coalesce(p_opening_cost, -1), 2);
  v_qty_total numeric;
  v_value_total numeric;
  v_new_avg numeric;
  v_movement uuid;
begin
  v_me := public.require_owner();
  if v_new_cost < 0 then
    raise exception 'Opening stock price cannot be negative';
  end if;
  select * into v_product from public.products
  where id = p_product_id for update;
  if not found then raise exception 'Product not found'; end if;
  insert into public.product_costs (product_id) values (p_product_id)
  on conflict (product_id) do nothing;
  select * into v_cost from public.product_costs
  where product_id = p_product_id for update;
  if round(v_cost.opening_cost, 2) = v_new_cost then
    return v_cost.avg_cost;
  end if;
  select v_cost.opening_stock + coalesce(sum(pi.qty), 0),
         v_cost.opening_stock * v_new_cost + coalesce(sum(pi.qty * pi.rate), 0)
    into v_qty_total, v_value_total
  from public.purchase_items pi
  join public.purchases pu on pu.id = pi.purchase_id
  where pi.product_id = p_product_id and pu.status = 'active';
  v_new_avg := case when v_qty_total > 0
                    then round(v_value_total / v_qty_total, 2)
                    else v_new_cost end;
  update public.product_costs
  set opening_cost = v_new_cost, avg_cost = v_new_avg, updated_at = now()
  where product_id = p_product_id;
  update public.products set updated_at = now() where id = p_product_id;
  insert into public.stock_movements
    (product_id, date, type, qty, ref, note, balance_after, created_by)
  values (p_product_id, current_date, 'adjustment', 0,
          'Opening stock price changed', '', v_product.stock, v_me.id)
  returning id into v_movement;
  insert into public.movement_rates (movement_id, rate)
  values (v_movement, v_new_cost);
  return v_new_avg;
end;
$$;

revoke all on function public.update_opening_cost(uuid,numeric) from public, anon;
grant execute on function public.update_opening_cost(uuid,numeric) to authenticated;

-- Verify: RPC exists and cost tables are still owner-only.
select
  exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'update_opening_cost'
  ) as update_opening_cost_exists,
  (select relrowsecurity from pg_class where oid = 'public.product_costs'::regclass) as product_costs_rls_on,
  exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'product_costs'
      and policyname = 'product_costs_owner'
  ) as product_costs_owner_policy;
