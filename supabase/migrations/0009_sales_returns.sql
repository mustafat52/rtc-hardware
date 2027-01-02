-- ============================================================================
-- 0009 — Sales returns
-- Run ONCE in Supabase SQL Editor, AFTER 0008, on the live project where
-- 0001 already ran. Idempotent: safe to re-run. Changes no existing
-- orders, stock or dues by itself.
--
-- What it adds: sales_returns + items (+ owner-only cost snapshots),
-- RET-0001 numbering, atomic create/update/delete return RPCs
-- (employee creates at the counter; edit/delete owner-only), customer
-- advance application, and guards so an order with a return cannot be
-- edited/deleted/voided and return-adjustment payment rows cannot be
-- edited as cash. Fresh projects do NOT need this file: current 0001
-- already contains everything below.
-- ============================================================================

-- ---------------------------------------------------------------- sales returns
-- Customer brings back part/all of an order: stock re-added at the
-- original cost snapshot (average cost unchanged), credit = billed rate
-- less the proportional share of the order discount, settled by
-- adjusting dues (excess = customer advance) or refunding now.
alter table public.shop_settings
  add column if not exists next_return_seq int not null default 1;

create table if not exists public.sales_returns (
  id uuid primary key default gen_random_uuid(),
  return_no text not null unique,
  sale_id uuid not null references public.sales (id),
  bill_no text not null,
  customer_id uuid references public.customers (id),
  customer_name text not null,
  customer_phone text not null default '',
  date date not null default current_date,
  subtotal numeric(12,2) not null default 0 check (subtotal >= 0),
  discount_share numeric(12,2) not null default 0 check (discount_share >= 0),
  total numeric(12,2) not null default 0 check (total >= 0),
  settlement text not null default 'adjust' check (settlement in ('adjust','refund')),
  adjusted_amount numeric(12,2) not null default 0 check (adjusted_amount >= 0),
  refund_amount numeric(12,2) not null default 0 check (refund_amount >= 0),
  refund_mode text not null default '',
  advance_amount numeric(12,2) not null default 0 check (advance_amount >= 0),
  reason text not null default '',
  status text not null default 'active' check (status in ('active','deleted')),
  created_by uuid references public.profiles (id),
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz
);

create table if not exists public.sales_return_items (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  return_id uuid not null references public.sales_returns (id) on delete cascade,
  sale_item_id uuid references public.sale_items (id),
  product_id uuid references public.products (id),
  product_name text not null,
  qty numeric(12,2) not null check (qty > 0),
  rate numeric(12,2) not null check (rate >= 0),
  amount numeric(12,2) not null check (amount >= 0),
  net_amount numeric(12,2) not null default 0 check (net_amount >= 0)
);

-- Cost snapshots owner-only, same as sale_item_costs.
create table if not exists public.sales_return_item_costs (
  return_item_id uuid primary key references public.sales_return_items (id) on delete cascade,
  product_id uuid references public.products (id),
  avg_cost numeric(12,2) not null default 0 check (avg_cost >= 0)
);

create index if not exists idx_sales_returns_date on public.sales_returns (date);
create index if not exists idx_sales_returns_sale on public.sales_returns (sale_id);
create index if not exists idx_sales_returns_customer on public.sales_returns (customer_id);
create index if not exists idx_sales_return_items_return on public.sales_return_items (return_id);
create index if not exists idx_sales_return_items_product on public.sales_return_items (product_id);
create index if not exists idx_sales_return_items_seq on public.sales_return_items (seq);

-- Return-adjustment rows live in payments (so every due figure updates)
-- with non-cash modes; widen the mode check and link them to the return.
alter table public.payments
  add column if not exists return_id uuid references public.sales_returns (id);
do $$ begin
  alter table public.payments
    add constraint payments_return_fk
    foreign key (return_id) references public.sales_returns (id);
exception when duplicate_object then null;
end $$;
alter table public.payments drop constraint if exists payments_mode_check;
alter table public.payments add constraint payments_mode_check
  check (mode in ('Cash','UPI','Card','Bank Transfer','Sales Return','Customer Advance'));
create index if not exists idx_payments_return on public.payments (return_id);

alter table public.stock_movements drop constraint if exists stock_movements_type_check;
alter table public.stock_movements add constraint stock_movements_type_check
  check (type in ('opening','purchase','sale','adjustment','void-purchase',
                  'void-sale','sales-return','void-sales-return'));

alter table public.sales_returns enable row level security;
alter table public.sales_return_items enable row level security;
alter table public.sales_return_item_costs enable row level security;
drop policy if exists sales_returns_select on public.sales_returns;
create policy sales_returns_select on public.sales_returns
  for select to authenticated using (public.is_active_user());
drop policy if exists sales_return_items_select on public.sales_return_items;
create policy sales_return_items_select on public.sales_return_items
  for select to authenticated using (public.is_active_user());
drop policy if exists sales_return_item_costs_owner on public.sales_return_item_costs;
create policy sales_return_item_costs_owner on public.sales_return_item_costs
  for select to authenticated using (public.is_owner());
revoke all on public.sales_returns, public.sales_return_items,
  public.sales_return_item_costs from anon, authenticated;
grant select on public.sales_returns, public.sales_return_items to authenticated;
grant select on public.sales_return_item_costs to authenticated;

-- Advance / refund-payable balance held for a customer.
create or replace function public.customer_advance_balance(p_customer_id uuid)
returns numeric
language sql stable security definer set search_path = ''
as $$
  select round(
    coalesce((select sum(advance_amount) from public.sales_returns
              where customer_id = p_customer_id and status = 'active'), 0)
    - coalesce((select sum(amount) from public.payments
                where party_type = 'customer' and party_id = p_customer_id
                  and mode = 'Customer Advance'), 0), 2);
$$;
revoke all on function public.customer_advance_balance(uuid)
  from public, anon, authenticated;

-- Shared return computation: validates lines against sold-minus-returned
-- and prices the credit with the proportional discount share, computed
-- cumulatively so full return (in parts) credits exactly the order total.
-- Returns jsonb {items:[...], subtotal, discountShare, total}.
create or replace function public.compute_sales_return(
  p_sale public.sales, p_items jsonb, p_exclude_return_id uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_row record;
  v_line record;
  v_items jsonb := '[]'::jsonb;
  v_subtotal numeric := 0;
  v_prev_gross numeric;
  v_prev_net numeric;
  v_factor numeric;
  v_total numeric;
  v_allocated numeric := 0;
  v_net numeric;
  v_count int;
  v_idx int := 0;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0 then
    raise exception 'Enter return qty for at least one item';
  end if;
  select count(*) into v_count
  from jsonb_array_elements(p_items) e
  where coalesce((e->>'qty')::numeric, 0) > 0;
  if v_count = 0 then
    raise exception 'Enter return qty for at least one item';
  end if;

  for v_row in
    select (e->>'productId')::uuid as product_id,
           (e->>'rate')::numeric as rate,
           sum((e->>'qty')::numeric) as qty
    from jsonb_array_elements(p_items) e
    where coalesce((e->>'qty')::numeric, 0) > 0
    group by 1, 2
  loop
    select si.id as sale_item_id, si.product_name, si.qty as sold_qty,
           coalesce((select sum(ri.qty)
                     from public.sales_return_items ri
                     join public.sales_returns r on r.id = ri.return_id
                     where r.sale_id = p_sale.id and r.status = 'active'
                       and (p_exclude_return_id is null or r.id <> p_exclude_return_id)
                       and ri.product_id = si.product_id
                       and round(ri.rate, 2) = round(si.rate, 2)), 0) as returned_qty,
           coalesce((select avg_cost from public.sale_item_costs
                     where sale_item_id = si.id), 0) as avg_cost
    into v_line
    from public.sale_items si
    where si.sale_id = p_sale.id and si.product_id = v_row.product_id
      and round(si.rate, 2) = round(v_row.rate, 2)
    limit 1;
    if not found then
      raise exception 'One of the returned items is not on this order';
    end if;
    if round(v_row.qty, 2) > round(v_line.sold_qty - v_line.returned_qty, 2) + 0.001 then
      raise exception 'Only % of % can still be returned on this order (sold %, already returned %).',
        round(v_line.sold_qty - v_line.returned_qty, 2), v_line.product_name,
        v_line.sold_qty, v_line.returned_qty;
    end if;
    v_subtotal := v_subtotal + round(v_row.qty * v_row.rate, 2);
    v_items := v_items || jsonb_build_object(
      'saleItemId', v_line.sale_item_id,
      'productId', v_row.product_id,
      'productName', v_line.product_name,
      'qty', round(v_row.qty, 2),
      'rate', v_row.rate,
      'amount', round(v_row.qty * v_row.rate, 2),
      'avgCost', v_line.avg_cost);
  end loop;
  v_subtotal := round(v_subtotal, 2);

  select coalesce(sum(subtotal), 0), coalesce(sum(total), 0)
  into v_prev_gross, v_prev_net
  from public.sales_returns
  where sale_id = p_sale.id and status = 'active'
    and (p_exclude_return_id is null or id <> p_exclude_return_id);
  v_factor := case when p_sale.subtotal > 0
                   then p_sale.total / p_sale.subtotal else 1 end;
  v_total := round(round((v_prev_gross + v_subtotal) * v_factor, 2) - v_prev_net, 2);

  -- Per-line net amounts; last line takes the rounding remainder.
  for v_row in select value as item from jsonb_array_elements(v_items) loop
    v_idx := v_idx + 1;
    if v_idx = jsonb_array_length(v_items) then
      v_net := round(v_total - v_allocated, 2);
    else
      v_net := round((v_row.item->>'amount')::numeric * v_factor, 2);
      v_allocated := round(v_allocated + v_net, 2);
    end if;
    v_items := jsonb_set(v_items, array[(v_idx - 1)::text, 'netAmount'],
                         to_jsonb(v_net));
  end loop;

  return jsonb_build_object(
    'items', v_items,
    'subtotal', v_subtotal,
    'discountShare', round(v_subtotal - v_total, 2),
    'total', v_total);
end;
$$;
revoke all on function public.compute_sales_return(public.sales, jsonb, uuid)
  from public, anon, authenticated;

-- Settlement shared by create/edit: adjust dues (this order first, then
-- oldest) with 'Sales Return' payment rows, excess as advance; or refund.
create or replace function public.settle_sales_return(
  p_return_id uuid, p_settlement text, p_refund_mode text, p_actor public.profiles
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_ret public.sales_returns;
  v_bill record;
  v_remaining numeric;
  v_alloc numeric;
  v_due numeric;
begin
  select * into v_ret from public.sales_returns where id = p_return_id for update;
  if p_settlement = 'refund' then
    if coalesce(p_refund_mode, '') not in ('Cash','UPI','Card','Bank Transfer') then
      raise exception 'Choose how the refund was given (Cash, UPI, Card or Bank Transfer)';
    end if;
    update public.sales_returns set
      settlement = 'refund', adjusted_amount = 0, advance_amount = 0,
      refund_amount = total, refund_mode = p_refund_mode
    where id = p_return_id;
    return;
  elsif p_settlement <> 'adjust' then
    raise exception 'Choose adjust against due or refund now';
  end if;

  v_remaining := v_ret.total;
  perform 1 from public.sales
  where customer_id = v_ret.customer_id and status = 'active'
  order by date, created_at for update;
  for v_bill in
    select b.id, b.bill_no,
           greatest(b.total - b.paid - coalesce(pay.paid_later, 0), 0) as due
    from public.sales b
    left join (select bill_id, sum(amount) as paid_later
               from public.payments group by bill_id) pay on pay.bill_id = b.id
    where b.customer_id = v_ret.customer_id and b.status = 'active'
      and greatest(b.total - b.paid - coalesce(pay.paid_later, 0), 0) > 0
    order by (b.id = v_ret.sale_id) desc, b.date, b.created_at
  loop
    exit when v_remaining <= 0;
    v_alloc := round(least(v_bill.due, v_remaining), 2);
    if v_alloc <= 0 then continue; end if;
    insert into public.payments
      (party_type, party_id, party_name, bill_id, bill_no, date, amount,
       mode, note, return_id, created_by, created_by_name)
    values ('customer', v_ret.customer_id, v_ret.customer_name,
            v_bill.id, v_bill.bill_no, v_ret.date, v_alloc,
            'Sales Return',
            'Sales return ' || v_ret.return_no || ' against ' || v_ret.bill_no,
            p_return_id, p_actor.id, p_actor.username);
    v_remaining := round(v_remaining - v_alloc, 2);
  end loop;
  update public.sales_returns set
    settlement = 'adjust',
    adjusted_amount = round(total - v_remaining, 2),
    advance_amount = v_remaining,
    refund_amount = 0, refund_mode = ''
  where id = p_return_id;
end;
$$;
revoke all on function public.settle_sales_return(uuid, text, text, public.profiles)
  from public, anon, authenticated;

create or replace function public.create_sales_return(
  p_sale_id uuid, p_date date, p_items jsonb, p_settlement text,
  p_refund_mode text, p_reason text, p_request_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_sale public.sales;
  v_computed jsonb;
  v_item jsonb;
  v_return_id uuid;
  v_return_item_id uuid;
  v_return_no text;
  v_seq int;
  v_product public.products;
  v_movement uuid;
  v_payload jsonb := jsonb_build_object(
    'saleId', p_sale_id, 'date', p_date, 'items', p_items,
    'settlement', p_settlement, 'refundMode', p_refund_mode,
    'reason', p_reason);
  v_existing jsonb;
begin
  v_me := public.require_active();
  v_existing := public.idempotency_lookup(p_request_id, 'create_sales_return', v_payload);
  if v_existing is not null then return v_existing; end if;
  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found then raise exception 'Order not found'; end if;
  if v_sale.status <> 'active' then
    raise exception 'Items can be returned only against an active order';
  end if;
  if coalesce(p_date, current_date) < v_sale.date then
    raise exception 'Return date cannot be before the order date';
  end if;
  perform 1 from public.products p
  where p.id in (select (e->>'productId')::uuid from jsonb_array_elements(p_items) e)
  order by p.id for update;

  v_computed := public.compute_sales_return(v_sale, p_items, null);

  loop
    update public.shop_settings
    set next_return_seq = next_return_seq + 1
    where id = 1
    returning next_return_seq - 1 into v_seq;
    v_return_no := 'RET-' || lpad(v_seq::text, 4, '0');
    exit when not exists (
      select 1 from public.sales_returns where return_no = v_return_no);
  end loop;

  insert into public.sales_returns
    (return_no, sale_id, bill_no, customer_id, customer_name,
     customer_phone, date, subtotal, discount_share, total, settlement,
     reason, created_by, created_by_name)
  values
    (v_return_no, v_sale.id, v_sale.bill_no, v_sale.customer_id,
     v_sale.customer_name, v_sale.customer_phone,
     coalesce(p_date, current_date),
     (v_computed->>'subtotal')::numeric,
     (v_computed->>'discountShare')::numeric,
     (v_computed->>'total')::numeric,
     coalesce(p_settlement, 'adjust'),
     trim(coalesce(p_reason, '')), v_me.id, v_me.username)
  returning id into v_return_id;

  for v_item in select value from jsonb_array_elements(v_computed->'items') loop
    insert into public.sales_return_items
      (return_id, sale_item_id, product_id, product_name, qty, rate,
       amount, net_amount)
    values (v_return_id, (v_item->>'saleItemId')::uuid,
            (v_item->>'productId')::uuid, v_item->>'productName',
            (v_item->>'qty')::numeric, (v_item->>'rate')::numeric,
            (v_item->>'amount')::numeric, (v_item->>'netAmount')::numeric)
    returning id into v_return_item_id;
    insert into public.sales_return_item_costs
      (return_item_id, product_id, avg_cost)
    values (v_return_item_id, (v_item->>'productId')::uuid,
            coalesce((v_item->>'avgCost')::numeric, 0));

    update public.products
    set stock = round(stock + (v_item->>'qty')::numeric, 2),
        updated_at = now()
    where id = (v_item->>'productId')::uuid
    returning * into v_product;
    insert into public.stock_movements
      (product_id, date, type, qty, ref, note, balance_after, created_by)
    values (v_product.id, coalesce(p_date, current_date), 'sales-return',
            (v_item->>'qty')::numeric,
            'Sales return ' || v_return_no || ' against ' || v_sale.bill_no,
            trim(coalesce(p_reason, '')), v_product.stock, v_me.id)
    returning id into v_movement;
    insert into public.movement_rates (movement_id, rate)
    values (v_movement, (v_item->>'rate')::numeric);
  end loop;

  perform public.settle_sales_return(
    v_return_id, coalesce(p_settlement, 'adjust'),
    coalesce(p_refund_mode, ''), v_me);

  perform public.idempotency_store(
    p_request_id, 'create_sales_return', v_payload,
    jsonb_build_object('id', v_return_id, 'returnNo', v_return_no), v_me.id);
  return jsonb_build_object('id', v_return_id, 'returnNo', v_return_no);
end;
$$;

create or replace function public.delete_sales_return(p_return_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_ret public.sales_returns;
  v_row record;
  v_product public.products;
  v_movement uuid;
  v_old_items jsonb;
begin
  v_me := public.require_owner();
  select * into v_ret from public.sales_returns
  where id = p_return_id for update;
  if not found or v_ret.status <> 'active' then
    raise exception 'Sales return not found';
  end if;
  if v_ret.customer_id is not null and v_ret.advance_amount > 0
     and public.customer_advance_balance(v_ret.customer_id)
         < v_ret.advance_amount - 0.001 then
    raise exception 'This return''s advance has already been used against a due. It cannot be deleted now.';
  end if;
  perform 1 from public.products p
  where p.id in (select product_id from public.sales_return_items
                 where return_id = p_return_id)
  order by p.id for update;
  for v_row in
    select product_id, sum(qty) as qty, max(rate) as rate
    from public.sales_return_items
    where return_id = p_return_id and product_id is not null
    group by product_id
  loop
    select * into v_product from public.products where id = v_row.product_id;
    if v_product.stock < v_row.qty then
      raise exception 'Cannot delete: only % % of % left, but this return added %. Some returned stock is already sold.',
        v_product.stock, v_product.unit, v_product.name, v_row.qty;
    end if;
  end loop;

  update public.sales_returns
  set status = 'deleted', deleted_at = now()
  where id = p_return_id;
  delete from public.payments where return_id = p_return_id;

  for v_row in
    select product_id, sum(qty) as qty, max(rate) as rate
    from public.sales_return_items
    where return_id = p_return_id and product_id is not null
    group by product_id
  loop
    update public.products
    set stock = round(stock - v_row.qty, 2), updated_at = now()
    where id = v_row.product_id
    returning * into v_product;
    insert into public.stock_movements
      (product_id, date, type, qty, ref, note, balance_after, created_by)
    values (v_row.product_id, current_date, 'void-sales-return', -v_row.qty,
            'Sales return deleted ' || v_ret.return_no
              || ' against ' || v_ret.bill_no,
            '', v_product.stock, v_me.id)
    returning id into v_movement;
    insert into public.movement_rates (movement_id, rate)
    values (v_movement, v_row.rate);
  end loop;
end;
$$;

create or replace function public.update_sales_return(
  p_return_id uuid, p_date date, p_items jsonb, p_settlement text,
  p_refund_mode text, p_reason text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_ret public.sales_returns;
  v_sale public.sales;
  v_computed jsonb;
  v_item jsonb;
  v_return_item_id uuid;
  v_row record;
  v_product public.products;
  v_movement uuid;
  v_old_items jsonb;
begin
  v_me := public.require_owner();
  select * into v_ret from public.sales_returns
  where id = p_return_id for update;
  if not found or v_ret.status <> 'active' then
    raise exception 'Sales return not found';
  end if;
  select * into v_sale from public.sales where id = v_ret.sale_id for update;
  if not found or v_sale.status <> 'active' then
    raise exception 'The order for this return is no longer active';
  end if;
  if coalesce(p_date, v_ret.date) < v_sale.date then
    raise exception 'Return date cannot be before the order date';
  end if;
  perform 1 from public.products p
  where p.id in (
    select product_id from public.sales_return_items where return_id = p_return_id
    union
    select (e->>'productId')::uuid from jsonb_array_elements(p_items) e
  ) order by p.id for update;

  v_computed := public.compute_sales_return(v_sale, p_items, p_return_id);
  select coalesce(jsonb_agg(jsonb_build_object(
           'productId', product_id, 'qty', qty)), '[]'::jsonb)
  into v_old_items
  from (select product_id, sum(qty) as qty from public.sales_return_items
        where return_id = p_return_id group by product_id) old_rows;

  -- Stock moves only by old-vs-new difference; never below zero.
  for v_row in
    select coalesce(o.product_id, n.product_id) as product_id,
           coalesce(n.qty, 0) - coalesce(o.qty, 0) as delta
    from (select (e->>'productId')::uuid as product_id,
                 sum((e->>'qty')::numeric) as qty
          from jsonb_array_elements(v_old_items) e group by 1) o
    full join (select (e->>'productId')::uuid as product_id,
                      sum((e->>'qty')::numeric) as qty
               from jsonb_array_elements(v_computed->'items') e
               group by 1) n on n.product_id = o.product_id
  loop
    select * into v_product from public.products where id = v_row.product_id;
    if found and round(v_product.stock + v_row.delta, 2) < 0 then
      raise exception 'Cannot save: % stock would go below 0. Some returned stock is already sold.',
        v_product.name;
    end if;
  end loop;

  delete from public.payments where return_id = p_return_id;
  delete from public.sales_return_items where return_id = p_return_id;

  update public.sales_returns set
    date = coalesce(p_date, date),
    subtotal = (v_computed->>'subtotal')::numeric,
    discount_share = (v_computed->>'discountShare')::numeric,
    total = (v_computed->>'total')::numeric,
    reason = trim(coalesce(p_reason, '')),
    edited_at = now()
  where id = p_return_id;

  for v_item in select value from jsonb_array_elements(v_computed->'items') loop
    insert into public.sales_return_items
      (return_id, sale_item_id, product_id, product_name, qty, rate,
       amount, net_amount)
    values (p_return_id, (v_item->>'saleItemId')::uuid,
            (v_item->>'productId')::uuid, v_item->>'productName',
            (v_item->>'qty')::numeric, (v_item->>'rate')::numeric,
            (v_item->>'amount')::numeric, (v_item->>'netAmount')::numeric)
    returning id into v_return_item_id;
    insert into public.sales_return_item_costs
      (return_item_id, product_id, avg_cost)
    values (v_return_item_id, (v_item->>'productId')::uuid,
            coalesce((v_item->>'avgCost')::numeric, 0));
  end loop;

  perform public.settle_sales_return(
    p_return_id, coalesce(p_settlement, 'adjust'),
    coalesce(p_refund_mode, ''), v_me);
  if v_ret.customer_id is not null
     and public.customer_advance_balance(v_ret.customer_id) < -0.001 then
    raise exception 'This return''s advance has already been used against a due, so it cannot be reduced this much.';
  end if;

  for v_row in
    select coalesce(o.product_id, n.product_id) as product_id,
           coalesce(n.qty, 0) - coalesce(o.qty, 0) as delta
    from (select (e->>'productId')::uuid as product_id,
                 sum((e->>'qty')::numeric) as qty
          from jsonb_array_elements(v_old_items) e group by 1) o
    full join (select (e->>'productId')::uuid as product_id,
                      sum((e->>'qty')::numeric) as qty
               from jsonb_array_elements(v_computed->'items') e
               group by 1) n on n.product_id = o.product_id
  loop
    if round(v_row.delta, 2) = 0 then continue; end if;
    update public.products
    set stock = round(stock + v_row.delta, 2), updated_at = now()
    where id = v_row.product_id
    returning * into v_product;
    if found then
      insert into public.stock_movements
        (product_id, date, type, qty, ref, note, balance_after, created_by)
      values (v_row.product_id, coalesce(p_date, v_ret.date), 'sales-return',
              round(v_row.delta, 2),
              'Sales return edited ' || v_ret.return_no
                || ' against ' || v_ret.bill_no,
              '', v_product.stock, v_me.id);
    end if;
  end loop;
end;
$$;

create or replace function public.apply_customer_advance(
  p_customer_id uuid, p_amount numeric, p_date date default null,
  p_request_id uuid default null
) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_customer public.customers;
  v_advance numeric;
  v_due numeric;
  v_remaining numeric := coalesce(p_amount, 0);
  v_alloc numeric;
  v_count int := 0;
  v_bill record;
  v_payload jsonb := jsonb_build_object(
    'customerId', p_customer_id, 'amount', p_amount, 'date', p_date);
  v_existing jsonb;
begin
  v_me := public.require_active();
  v_existing := public.idempotency_lookup(
    p_request_id, 'apply_customer_advance', v_payload);
  if v_existing is not null then
    return coalesce((v_existing->>'count')::int, 0);
  end if;
  select * into v_customer from public.customers
  where id = p_customer_id for update;
  if not found then raise exception 'Customer not found'; end if;
  if v_remaining <= 0 then
    raise exception 'Advance amount must be more than 0';
  end if;
  v_advance := public.customer_advance_balance(p_customer_id);
  if v_remaining > v_advance + 0.001 then
    raise exception 'Amount is more than the advance balance (%)', v_advance;
  end if;
  perform 1 from public.sales
  where customer_id = p_customer_id and status = 'active'
  order by date, created_at for update;
  select coalesce(sum(greatest(b.total - b.paid
             - coalesce(pay.paid_later, 0), 0)), 0)
  into v_due
  from public.sales b
  left join (select bill_id, sum(amount) as paid_later
             from public.payments group by bill_id) pay on pay.bill_id = b.id
  where b.customer_id = p_customer_id and b.status = 'active';
  if v_due <= 0 then
    raise exception 'No due amount pending for this customer';
  end if;
  if v_remaining > v_due + 0.001 then
    raise exception 'Amount is more than total due (%)', v_due;
  end if;
  for v_bill in
    select b.id, b.bill_no,
           greatest(b.total - b.paid - coalesce(pay.paid_later, 0), 0) as due
    from public.sales b
    left join (select bill_id, sum(amount) as paid_later
               from public.payments group by bill_id) pay on pay.bill_id = b.id
    where b.customer_id = p_customer_id and b.status = 'active'
      and greatest(b.total - b.paid - coalesce(pay.paid_later, 0), 0) > 0
    order by b.date, b.created_at
  loop
    exit when v_remaining <= 0;
    v_alloc := round(least(v_bill.due, v_remaining), 2);
    if v_alloc <= 0 then continue; end if;
    insert into public.payments
      (party_type, party_id, party_name, bill_id, bill_no, date, amount,
       mode, note, created_by, created_by_name)
    values ('customer', p_customer_id, v_customer.name, v_bill.id,
            v_bill.bill_no, coalesce(p_date, current_date), v_alloc,
            'Customer Advance', 'Advance adjusted against due',
            v_me.id, v_me.username);
    v_remaining := round(v_remaining - v_alloc, 2);
    v_count := v_count + 1;
  end loop;
  perform public.idempotency_store(
    p_request_id, 'apply_customer_advance', v_payload,
    jsonb_build_object('count', v_count), v_me.id);
  return v_count;
end;
$$;

revoke all on function public.create_sales_return(uuid,date,jsonb,text,text,text,uuid) from public, anon;
revoke all on function public.update_sales_return(uuid,date,jsonb,text,text,text) from public, anon;
revoke all on function public.delete_sales_return(uuid) from public, anon;
revoke all on function public.apply_customer_advance(uuid,numeric,date,uuid) from public, anon;
grant execute on function public.create_sales_return(uuid,date,jsonb,text,text,text,uuid) to authenticated;
grant execute on function public.update_sales_return(uuid,date,jsonb,text,text,text) to authenticated;
grant execute on function public.delete_sales_return(uuid) to authenticated;
grant execute on function public.apply_customer_advance(uuid,numeric,date,uuid) to authenticated;

-- ------------------------------------------------ refreshed guards / backup
create or replace function public.void_sale(p_sale_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_sale public.sales;
  v_row record;
  v_product public.products;
begin
  v_me := public.require_owner();
  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found or v_sale.status <> 'active' then
    raise exception 'Only an active sale can be voided';
  end if;
  if exists (select 1 from public.sales_returns
             where sale_id = p_sale_id and status = 'active') then
    raise exception 'This order has a sales return against it. Delete the return first, then void the order.';
  end if;
  perform 1 from public.products p
  where p.id in (select product_id from public.sale_items where sale_id = p_sale_id)
  order by p.id for update;

  update public.sales
  set status = 'void', voided_by = v_me.id, voided_at = now()
  where id = p_sale_id;

  for v_row in
    select product_id, sum(qty) as qty, max(rate) as rate
    from public.sale_items where sale_id = p_sale_id and product_id is not null
    group by product_id
  loop
    update public.products
    set stock = round(stock + v_row.qty, 2), updated_at = now()
    where id = v_row.product_id
    returning * into v_product;
    insert into public.stock_movements
      (product_id, date, type, qty, ref, note, balance_after, created_by)
    values (v_row.product_id, current_date, 'void-sale', v_row.qty,
            'Void order ' || v_sale.bill_no, '', v_product.stock, v_me.id);
  end loop;
end;
$$;

create or replace function public.delete_sale(p_sale_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_sale public.sales;
  v_row record;
  v_product public.products;
begin
  v_me := public.require_owner();
  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found or v_sale.status <> 'active' then
    raise exception 'Only an active order can be deleted';
  end if;
  if exists (select 1 from public.sales_returns
             where sale_id = p_sale_id and status = 'active') then
    raise exception 'This order has a sales return against it. Delete the return first, then delete the order.';
  end if;
  perform 1 from public.products p
  where p.id in (select product_id from public.sale_items where sale_id = p_sale_id)
  order by p.id for update;
  update public.sales
  set status = 'deleted', deleted_at = now(), voided_by = v_me.id
  where id = p_sale_id;
  for v_row in
    select product_id, sum(qty) as qty from public.sale_items
    where sale_id = p_sale_id and product_id is not null group by product_id
  loop
    update public.products
    set stock = round(stock + v_row.qty, 2), updated_at = now()
    where id = v_row.product_id returning * into v_product;
    insert into public.stock_movements
      (product_id, date, type, qty, ref, note, balance_after, created_by)
    values (v_row.product_id, current_date, 'void-sale', v_row.qty,
            'Order deleted ' || v_sale.bill_no, '', v_product.stock, v_me.id);
  end loop;
end;
$$;

create or replace function public.update_sale(
  p_sale_id uuid, p_customer_name text, p_customer_phone text, p_date date,
  p_items jsonb, p_discount numeric, p_paid numeric, p_payment_mode text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_sale public.sales;
  v_phone text;
  v_customer public.customers;
  v_row record;
  v_product public.products;
  v_subtotal numeric := 0;
  v_discount numeric := coalesce(p_discount, 0);
  v_paid numeric := coalesce(p_paid, 0);
  v_total numeric;
  v_later numeric;
  v_item_id uuid;
  v_avg numeric;
begin
  v_me := public.require_owner();
  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found or v_sale.status <> 'active' then
    raise exception 'Only an active order can be edited';
  end if;
  if exists (select 1 from public.sales_returns
             where sale_id = p_sale_id and status = 'active') then
    raise exception 'This order has a sales return against it, so it cannot be edited. Delete the return first if the order itself was wrong.';
  end if;
  v_phone := public.normalize_party_phone(p_customer_phone);
  if v_phone = '' then
    raise exception 'Enter the customer mobile number (10 digits)';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one item';
  end if;
  if coalesce(p_payment_mode, 'Cash') not in ('Cash','UPI','Card','Bank Transfer','Credit') then
    raise exception 'Choose a valid payment mode';
  end if;

  perform 1 from public.products p
  where p.id in (
    select product_id from public.sale_items where sale_id = p_sale_id
    union
    select (e->>'productId')::uuid from jsonb_array_elements(p_items) e
  ) order by p.id for update;

  -- Reverse old stock, then validate new items against restored stock.
  update public.products p
  set stock = round(p.stock + old.qty, 2), updated_at = now()
  from (select product_id, sum(qty) as qty from public.sale_items
        where sale_id = p_sale_id and product_id is not null
        group by product_id) old
  where p.id = old.product_id;

  for v_row in
    select (e->>'productId')::uuid as product_id,
           (e->>'rate')::numeric as rate,
           sum((e->>'qty')::numeric) as qty
    from jsonb_array_elements(p_items) e group by 1, 2
  loop
    select * into v_product from public.products where id = v_row.product_id;
    if not found then raise exception 'One of the selected products no longer exists'; end if;
    if v_product.archived then
      raise exception '% is archived and cannot be added to an estimate', v_product.name;
    end if;
    if coalesce(v_row.qty, 0) <= 0 then
      raise exception 'Qty must be more than 0 for %', v_product.name;
    end if;
    if coalesce(v_row.rate, -1) < 0 then
      raise exception 'Rate cannot be negative for %', v_product.name;
    end if;
    v_subtotal := v_subtotal + round(v_row.qty * v_row.rate, 2);
  end loop;
  for v_row in
    select (e->>'productId')::uuid as product_id,
           sum((e->>'qty')::numeric) as qty
    from jsonb_array_elements(p_items) e group by 1
  loop
    select * into v_product from public.products where id = v_row.product_id;
    if v_row.qty > v_product.stock then
      raise exception 'Only % % of % in stock. Reduce qty.',
        v_product.stock, v_product.unit, v_product.name;
    end if;
  end loop;
  v_subtotal := round(v_subtotal, 2);
  if v_discount < 0 or v_discount > v_subtotal then
    raise exception 'Discount cannot be more than the subtotal (%)', v_subtotal;
  end if;
  v_total := round(v_subtotal - v_discount, 2);
  if v_paid < 0 or v_paid > v_total then
    raise exception 'Paid amount cannot be more than the total (%)', v_total;
  end if;
  if v_paid > 0 and coalesce(p_payment_mode, 'Cash') = 'Credit' then
    raise exception 'Paid amount is entered, so choose Cash, UPI, Card or Bank Transfer. Use Credit only when nothing is paid.';
  end if;
  select coalesce(sum(amount), 0) into v_later
  from public.payments where bill_id = p_sale_id;
  if v_paid + v_later > v_total then
    raise exception 'Customer has already paid % on this bill. New total cannot be less than that.',
      round(v_paid + v_later, 2);
  end if;

  select * into v_customer from public.customers where phone = v_phone limit 1;
  if not found then
    insert into public.customers (name, phone, created_by)
    values (coalesce(nullif(trim(p_customer_name), ''), v_phone), v_phone, v_me.id)
    returning * into v_customer;
  elsif length(trim(coalesce(p_customer_name, ''))) > 0
        and v_customer.name = v_customer.phone then
    update public.customers set name = trim(p_customer_name)
    where id = v_customer.id returning * into v_customer;
  end if;

  -- Preserve original cost snapshot per product where it was on the bill.
  create temp table if not exists tmp_old_costs
    (product_id uuid primary key, avg_cost numeric) on commit drop;
  delete from tmp_old_costs;
  insert into tmp_old_costs
  select si.product_id, max(c.avg_cost)
  from public.sale_items si
  join public.sale_item_costs c on c.sale_item_id = si.id
  where si.sale_id = p_sale_id and si.product_id is not null
  group by si.product_id;

  -- Movement deltas (old qty - new qty) before items are replaced.
  insert into public.stock_movements
    (product_id, date, type, qty, ref, note, balance_after, created_by)
  select d.product_id, current_date, 'adjustment', d.delta,
         'Order edited ' || v_sale.bill_no, '',
         (select stock from public.products where id = d.product_id)
           - coalesce((select sum((e->>'qty')::numeric)
                       from jsonb_array_elements(p_items) e
                       where (e->>'productId')::uuid = d.product_id), 0),
         v_me.id
  from (
    select coalesce(old.product_id, new.product_id) as product_id,
           round(coalesce(old.qty, 0) - coalesce(new.qty, 0), 2) as delta
    from (select product_id, sum(qty) as qty from public.sale_items
          where sale_id = p_sale_id and product_id is not null
          group by product_id) old
    full join (select (e->>'productId')::uuid as product_id,
                      sum((e->>'qty')::numeric) as qty
               from jsonb_array_elements(p_items) e group by 1) new
      on new.product_id = old.product_id
  ) d
  where d.delta <> 0;

  delete from public.sale_items where sale_id = p_sale_id;

  for v_row in
    select (e->>'productId')::uuid as product_id,
           (e->>'rate')::numeric as rate,
           sum((e->>'qty')::numeric) as qty
    from jsonb_array_elements(p_items) e group by 1, 2 order by 1
  loop
    select * into v_product from public.products where id = v_row.product_id;
    select avg_cost into v_avg from tmp_old_costs where product_id = v_row.product_id;
    if v_avg is null then
      select coalesce(avg_cost, 0) into v_avg
      from public.product_costs where product_id = v_row.product_id;
      v_avg := coalesce(v_avg, 0);
    end if;
    insert into public.sale_items (sale_id, product_id, product_name, qty, rate, amount)
    values (p_sale_id, v_product.id, v_product.name, v_row.qty, v_row.rate,
            round(v_row.qty * v_row.rate, 2))
    returning id into v_item_id;
    insert into public.sale_item_costs (sale_item_id, product_id, avg_cost)
    values (v_item_id, v_product.id, v_avg);
    update public.products
    set stock = round(stock - v_row.qty, 2), updated_at = now()
    where id = v_product.id;
  end loop;

  update public.sales set
    customer_id = v_customer.id,
    customer_name = v_customer.name,
    customer_phone = v_phone,
    date = coalesce(p_date, date),
    subtotal = v_subtotal, discount = v_discount, total = v_total,
    paid = v_paid, payment_mode = coalesce(p_payment_mode, 'Cash'),
    edited_at = now()
  where id = p_sale_id;
end;
$$;

create or replace function public.update_party(
  p_party_type text, p_party_id uuid, p_name text, p_phone text, p_address text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_phone text;
  v_name text;
begin
  perform public.require_owner();
  v_phone := public.normalize_party_phone(p_phone);
  if v_phone = '' then
    raise exception 'Enter the % mobile number (10 digits)', p_party_type;
  end if;
  v_name := coalesce(nullif(trim(p_name), ''), v_phone);
  if p_party_type = 'supplier' then
    if exists (select 1 from public.suppliers where phone = v_phone and id <> p_party_id) then
      raise exception 'Another supplier already has this mobile number';
    end if;
    update public.suppliers
    set name = v_name, phone = v_phone, address = coalesce(p_address, '')
    where id = p_party_id;
    if not found then raise exception 'Party not found'; end if;
    update public.purchases set supplier_name = v_name where supplier_id = p_party_id;
  elsif p_party_type = 'customer' then
    if exists (select 1 from public.customers where phone = v_phone and id <> p_party_id) then
      raise exception 'Another customer already has this mobile number';
    end if;
    update public.customers
    set name = v_name, phone = v_phone, address = coalesce(p_address, '')
    where id = p_party_id;
    if not found then raise exception 'Party not found'; end if;
    update public.sales
    set customer_name = v_name, customer_phone = v_phone
    where customer_id = p_party_id;
    update public.estimates
    set customer_name = v_name, customer_phone = v_phone, updated_at = now()
    where customer_id = p_party_id;
    update public.sales_returns
    set customer_name = v_name, customer_phone = v_phone
    where customer_id = p_party_id;
  else
    raise exception 'Invalid party type';
  end if;
  update public.payments set party_name = v_name
  where party_type = p_party_type and party_id = p_party_id;
end;
$$;

create or replace function public.delete_party(
  p_party_type text, p_party_id uuid
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_bills int;
  v_estimates int := 0;
  v_payments int;
begin
  perform public.require_owner();
  if p_party_type = 'supplier' then
    select count(*) into v_bills from public.purchases
    where supplier_id = p_party_id and status = 'active';
  elsif p_party_type = 'customer' then
    select count(*) into v_bills from public.sales
    where customer_id = p_party_id and status = 'active';
    select count(*) into v_estimates from public.estimates
    where customer_id = p_party_id;
  else
    raise exception 'Invalid party type';
  end if;
  select count(*) into v_payments from public.payments
  where party_type = p_party_type and party_id = p_party_id;
  if p_party_type = 'customer' and exists (
    select 1 from public.sales_returns
    where customer_id = p_party_id and status = 'active') then
    raise exception 'Cannot delete: this customer has sales return(s) in history. Keep the record so dues and advance stay correct.';
  end if;
  -- Payments on deleted/void bills remain historical collection records;
  -- they do not trap the party forever.
  if v_bills > 0 or v_estimates > 0 then
    raise exception 'Cannot delete: this % has % active bill(s)% in history. Keep the record so dues and history stay correct.',
      p_party_type, v_bills,
      case when v_estimates > 0
           then ' and ' || v_estimates || ' estimate(s)' else '' end;
  end if;
  -- Deleted/void bills keep their name/phone snapshots; unlink the party
  -- row so the foreign key does not trap deletion forever.
  if p_party_type = 'supplier' then
    update public.purchases set supplier_id = null
    where supplier_id = p_party_id and status <> 'active';
    delete from public.suppliers where id = p_party_id;
  else
    update public.sales set customer_id = null
    where customer_id = p_party_id and status <> 'active';
    delete from public.customers where id = p_party_id;
  end if;
  if not found then raise exception 'Party not found'; end if;
end;
$$;

create or replace function public.update_payment(
  p_payment_id uuid, p_amount numeric, p_date date, p_mode text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_payment public.payments;
  v_bill_total numeric;
  v_bill_paid numeric;
  v_others numeric;
  v_max numeric;
begin
  perform public.require_owner();
  select * into v_payment from public.payments
  where id = p_payment_id for update;
  if not found then raise exception 'Payment not found'; end if;
  if v_payment.mode in ('Sales Return', 'Customer Advance') then
    raise exception 'This is a sales-return adjustment, not a cash payment. Edit the sales return instead.';
  end if;
  if coalesce(p_amount, 0) <= 0 then
    raise exception 'Payment amount must be more than 0';
  end if;
  if coalesce(p_mode, 'Cash') not in ('Cash','UPI','Card','Bank Transfer') then
    raise exception 'Choose how the payment was received/paid (Cash, UPI, Card or Bank Transfer)';
  end if;
  if v_payment.party_type = 'supplier' then
    select total, paid into v_bill_total, v_bill_paid
    from public.purchases where id = v_payment.bill_id and status = 'active';
  else
    select total, paid into v_bill_total, v_bill_paid
    from public.sales where id = v_payment.bill_id and status = 'active';
  end if;
  if v_bill_total is null then
    raise exception 'This payment belongs to a deleted/void bill and cannot be edited. Delete the payment instead if it was entered by mistake.';
  end if;
  if v_bill_total is not null then
    select coalesce(sum(amount), 0) into v_others from public.payments
    where bill_id = v_payment.bill_id and id <> p_payment_id;
    v_max := round(v_bill_total - v_bill_paid - v_others, 2);
    if p_amount > v_max then
      raise exception 'Amount is more than the due on this bill (%)', v_max;
    end if;
  end if;
  update public.payments set
    amount = round(p_amount, 2),
    date = coalesce(p_date, date),
    mode = coalesce(p_mode, 'Cash')
  where id = p_payment_id;
end;
$$;

create or replace function public.delete_payment(p_payment_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare v_mode text;
begin
  perform public.require_owner();
  select mode into v_mode from public.payments
  where id = p_payment_id for update;
  if not found then raise exception 'Payment not found'; end if;
  if v_mode in ('Sales Return', 'Customer Advance') then
    raise exception 'This is a sales-return adjustment, not a cash payment. Delete the sales return instead.';
  end if;
  delete from public.payments where id = p_payment_id;
end;
$$;

create or replace function public.clear_all_data(p_confirm text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.require_owner();
  if p_confirm <> 'CLEAR ALL DATA' then
    raise exception 'Type CLEAR ALL DATA to confirm';
  end if;
  delete from public.idempotency_keys;
  delete from public.payments;
  delete from public.sales_return_item_costs;
  delete from public.sales_return_items;
  delete from public.sales_returns;
  delete from public.estimate_items;
  delete from public.estimates;
  delete from public.sale_item_costs;
  delete from public.sale_items;
  delete from public.sales;
  delete from public.purchase_items;
  delete from public.purchases;
  delete from public.expenses;
  delete from public.movement_rates;
  delete from public.stock_movements;
  delete from public.product_costs;
  delete from public.products;
  delete from public.customers;
  delete from public.suppliers;
  update public.shop_settings
  set next_bill_seq = 1, next_estimate_seq = 1, next_return_seq = 1,
      setup_dismissed = false,
      last_backup_at = null, backup_nudge_dismissed_until = null
  where id = 1;
end;
$$;

create or replace function public.import_backup(p_state jsonb, p_confirm text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_settings jsonb := coalesce(p_state->'settings', '{}'::jsonb);
begin
  v_me := public.require_owner();
  if p_confirm <> 'RESTORE BACKUP' then
    raise exception 'Type RESTORE BACKUP to confirm';
  end if;
  if p_state is null or (p_state->>'version') is distinct from '1'
     or jsonb_typeof(p_state->'products') <> 'array'
     or jsonb_typeof(p_state->'suppliers') <> 'array'
     or jsonb_typeof(p_state->'customers') <> 'array'
     or jsonb_typeof(p_state->'purchases') <> 'array'
     or jsonb_typeof(p_state->'sales') <> 'array'
     or jsonb_typeof(p_state->'expenses') <> 'array'
     or jsonb_typeof(p_state->'payments') <> 'array'
     or jsonb_typeof(p_state->'movements') <> 'array' then
    raise exception 'This file is not a valid backup of this system. Nothing was restored.';
  end if;
  if exists (
    select 1 from (
      select lower(trim(e->>'code')) as code
      from jsonb_array_elements(p_state->'products') e
      where trim(coalesce(e->>'code', '')) <> ''
      group by 1 having count(*) > 1
    ) dup
  ) then
    raise exception 'This backup has duplicate product codes. Fix the codes before restoring. Nothing was restored.';
  end if;
  if exists (
    select 1 from (
      select e->>'billNo' as bill_no
      from jsonb_array_elements(p_state->'sales') e
      group by 1 having count(*) > 1
    ) dup
  ) then
    raise exception 'This backup has duplicate order numbers. Nothing was restored.';
  end if;
  if exists (
    select 1 from (
      select e->>'returnNo' as return_no
      from jsonb_array_elements(coalesce(p_state->'salesReturns', '[]'::jsonb)) e
      group by 1 having count(*) > 1
    ) dup
  ) then
    raise exception 'This backup has duplicate sales return numbers. Nothing was restored.';
  end if;

  delete from public.idempotency_keys;
  delete from public.payments;
  delete from public.sales_return_item_costs;
  delete from public.sales_return_items;
  delete from public.sales_returns;
  delete from public.estimate_items;
  delete from public.estimates;
  delete from public.sale_item_costs;
  delete from public.sale_items;
  delete from public.sales;
  delete from public.purchase_items;
  delete from public.purchases;
  delete from public.expenses;
  delete from public.movement_rates;
  delete from public.stock_movements;
  delete from public.product_costs;
  delete from public.products;
  delete from public.customers;
  delete from public.suppliers;

  insert into public.suppliers (id, name, phone, address, created_by)
  select public.backup_uuid(e->>'id'), e->>'name',
         public.normalize_party_phone(e->>'phone'),
         coalesce(e->>'address', ''), v_me.id
  from jsonb_array_elements(coalesce(p_state->'suppliers', '[]'::jsonb)) e;

  insert into public.customers (id, name, phone, address, created_by)
  select public.backup_uuid(e->>'id'), e->>'name',
         public.normalize_party_phone(e->>'phone'),
         coalesce(e->>'address', ''), v_me.id
  from jsonb_array_elements(coalesce(p_state->'customers', '[]'::jsonb)) e;

  insert into public.categories (name, created_by)
  select distinct coalesce(nullif(trim(e->>'category'), ''), 'Asian paints'), v_me.id
  from jsonb_array_elements(p_state->'products') e
  on conflict do nothing;
  insert into public.categories (name, created_by)
  select trim(e #>> '{}'), v_me.id
  from jsonb_array_elements(coalesce(p_state->'categories', '[]'::jsonb)) e
  where trim(e #>> '{}') <> ''
  on conflict do nothing;

  insert into public.products
    (id, name, code, category, brand, unit, selling_price, stock,
     low_stock_qty, archived, created_by)
  select public.backup_uuid(e->>'id'), e->>'name',
         coalesce(e->>'code', ''), coalesce(nullif(e->>'category', ''), 'Asian paints'),
         coalesce(e->>'brand', ''), coalesce(nullif(e->>'unit', ''), 'pcs'),
         coalesce((e->>'sellingPrice')::numeric, 0),
         greatest(coalesce((e->>'stock')::numeric, 0), 0),
         (select default_low_stock from public.shop_settings where id = 1),
         coalesce((e->>'archived')::boolean, false), v_me.id
  from jsonb_array_elements(p_state->'products') e;

  insert into public.product_costs (product_id, opening_stock, opening_cost, avg_cost)
  select public.backup_uuid(e->>'id'),
         coalesce((e->>'openingStock')::numeric, 0),
         coalesce((e->>'openingCost')::numeric, 0),
         coalesce((e->>'avgCost')::numeric, 0)
  from jsonb_array_elements(p_state->'products') e;

  insert into public.purchases
    (id, supplier_id, supplier_name, date, bill_no, subtotal, discount,
     total, paid, payment_mode, status, created_by, created_by_name)
  select public.backup_uuid(e->>'id'),
         case when e->>'supplierId' is null then null
              else public.backup_uuid(e->>'supplierId') end,
         e->>'supplierName', (e->>'date')::date, coalesce(e->>'billNo', '-'),
         (e->>'subtotal')::numeric, (e->>'discount')::numeric,
         (e->>'total')::numeric, (e->>'paid')::numeric,
         coalesce(nullif(e->>'paymentMode', ''), 'Cash'),
         coalesce(nullif(e->>'status', ''), 'active'),
         v_me.id, coalesce(e->>'createdBy', '')
  from jsonb_array_elements(coalesce(p_state->'purchases', '[]'::jsonb)) e;

  insert into public.purchase_items (purchase_id, product_id, product_name, qty, rate, amount)
  select public.backup_uuid(p->>'id'), public.backup_uuid(i->>'productId'),
         i->>'productName', (i->>'qty')::numeric, (i->>'rate')::numeric,
         (i->>'amount')::numeric
  from jsonb_array_elements(coalesce(p_state->'purchases', '[]'::jsonb)) p,
       jsonb_array_elements(coalesce(p->'items', '[]'::jsonb)) i;

  insert into public.sales
    (id, bill_no, customer_id, customer_name, customer_phone, date,
     subtotal, discount, total, paid, payment_mode, status,
     created_by, created_by_name, estimate_id)
  select public.backup_uuid(e->>'id'), e->>'billNo',
         case when e->>'customerId' is null then null
              else public.backup_uuid(e->>'customerId') end,
         coalesce(e->>'customerName', 'Walk-in customer'),
         coalesce(e->>'customerPhone', ''), (e->>'date')::date,
         (e->>'subtotal')::numeric, (e->>'discount')::numeric,
         (e->>'total')::numeric, (e->>'paid')::numeric,
         coalesce(nullif(e->>'paymentMode', ''), 'Cash'),
         coalesce(nullif(e->>'status', ''), 'active'),
         v_me.id, coalesce(e->>'createdBy', ''),
         case when e->>'estimateId' is null then null
              else public.backup_uuid(e->>'estimateId') end
  from jsonb_array_elements(coalesce(p_state->'sales', '[]'::jsonb)) e;

  insert into public.sale_items (id, sale_id, product_id, product_name, qty, rate, amount)
  select public.backup_uuid((s->>'id') || ':' || ord::text),
         public.backup_uuid(s->>'id'), public.backup_uuid(i->>'productId'),
         i->>'productName', (i->>'qty')::numeric, (i->>'rate')::numeric,
         (i->>'amount')::numeric
  from jsonb_array_elements(coalesce(p_state->'sales', '[]'::jsonb)) s,
       jsonb_array_elements(coalesce(s->'items', '[]'::jsonb)) with ordinality as t(i, ord);

  insert into public.sale_item_costs (sale_item_id, product_id, avg_cost)
  select public.backup_uuid((s->>'id') || ':' || ord::text),
         public.backup_uuid(i->>'productId'),
         coalesce((i->>'avgCost')::numeric, 0)
  from jsonb_array_elements(coalesce(p_state->'sales', '[]'::jsonb)) s,
       jsonb_array_elements(coalesce(s->'items', '[]'::jsonb)) with ordinality as t(i, ord);

  insert into public.estimates
    (id, estimate_no, customer_id, customer_name, customer_phone, date,
     validity_days, subtotal, discount, total, status, converted_sale_id,
     converted_bill_no, conversion_basis, created_by, created_by_name)
  select public.backup_uuid(e->>'id'), e->>'estimateNo',
         case when e->>'customerId' is null then null
              else public.backup_uuid(e->>'customerId') end,
         coalesce(e->>'customerName', e->>'customerPhone'),
         public.normalize_party_phone(e->>'customerPhone'),
         (e->>'date')::date,
         greatest(coalesce((e->>'validityDays')::int, 7), 1),
         (e->>'subtotal')::numeric, (e->>'discount')::numeric,
         (e->>'total')::numeric,
         coalesce(nullif(e->>'status', ''), 'open'),
         case when e->>'convertedSaleId' is null then null
              else public.backup_uuid(e->>'convertedSaleId') end,
         e->>'convertedBillNo', e->>'conversionBasis',
         v_me.id, coalesce(e->>'createdBy', '')
  from jsonb_array_elements(coalesce(p_state->'estimates', '[]'::jsonb)) e
  where public.normalize_party_phone(e->>'customerPhone') <> '';

  insert into public.estimate_items (estimate_id, product_id, product_name, qty, rate, amount)
  select public.backup_uuid(e->>'id'), public.backup_uuid(i->>'productId'),
         i->>'productName', (i->>'qty')::numeric, (i->>'rate')::numeric,
         (i->>'amount')::numeric
  from jsonb_array_elements(coalesce(p_state->'estimates', '[]'::jsonb)) e,
       jsonb_array_elements(coalesce(e->'items', '[]'::jsonb)) i
  where public.normalize_party_phone(e->>'customerPhone') <> '';

  insert into public.expenses
    (id, date, category, amount, payment_mode, note, created_by, created_by_name)
  select public.backup_uuid(e->>'id'), (e->>'date')::date, e->>'category',
         (e->>'amount')::numeric,
         coalesce(nullif(e->>'paymentMode', ''), 'Cash'),
         coalesce(e->>'note', ''), v_me.id, coalesce(e->>'createdBy', '')
  from jsonb_array_elements(coalesce(p_state->'expenses', '[]'::jsonb)) e;


  -- Sales returns (old backups have none). Inserted before payments,
  -- whose return-adjustment rows reference them.
  insert into public.sales_returns
    (id, return_no, sale_id, bill_no, customer_id, customer_name,
     customer_phone, date, subtotal, discount_share, total, settlement,
     adjusted_amount, refund_amount, refund_mode, advance_amount, reason,
     status, created_by, created_by_name)
  select public.backup_uuid(e->>'id'), e->>'returnNo',
         public.backup_uuid(e->>'saleId'), e->>'billNo',
         case when e->>'customerId' is null then null
              else public.backup_uuid(e->>'customerId') end,
         coalesce(e->>'customerName', ''), coalesce(e->>'customerPhone', ''),
         (e->>'date')::date,
         coalesce((e->>'subtotal')::numeric, 0),
         coalesce((e->>'discountShare')::numeric, 0),
         coalesce((e->>'total')::numeric, 0),
         coalesce(nullif(e->>'settlement', ''), 'adjust'),
         coalesce((e->>'adjustedAmount')::numeric, 0),
         coalesce((e->>'refundAmount')::numeric, 0),
         coalesce(e->>'refundMode', ''),
         coalesce((e->>'advanceAmount')::numeric, 0),
         coalesce(e->>'reason', ''),
         coalesce(nullif(e->>'status', ''), 'active'),
         v_me.id, coalesce(e->>'createdBy', '')
  from jsonb_array_elements(coalesce(p_state->'salesReturns', '[]'::jsonb)) e;

  insert into public.sales_return_items
    (id, return_id, sale_item_id, product_id, product_name, qty, rate,
     amount, net_amount)
  select public.backup_uuid((r->>'id') || ':' || ord::text),
         public.backup_uuid(r->>'id'),
         (select si.id from public.sale_items si
          where si.sale_id = public.backup_uuid(r->>'saleId')
            and si.product_id = public.backup_uuid(i->>'productId')
            and round(si.rate, 2) = round((i->>'rate')::numeric, 2)
          limit 1),
         public.backup_uuid(i->>'productId'), i->>'productName',
         (i->>'qty')::numeric, (i->>'rate')::numeric,
         (i->>'amount')::numeric,
         coalesce((i->>'netAmount')::numeric, (i->>'amount')::numeric)
  from jsonb_array_elements(coalesce(p_state->'salesReturns', '[]'::jsonb)) r,
       jsonb_array_elements(coalesce(r->'items', '[]'::jsonb))
         with ordinality as t(i, ord);

  insert into public.sales_return_item_costs (return_item_id, product_id, avg_cost)
  select public.backup_uuid((r->>'id') || ':' || ord::text),
         public.backup_uuid(i->>'productId'),
         coalesce((i->>'avgCost')::numeric, 0)
  from jsonb_array_elements(coalesce(p_state->'salesReturns', '[]'::jsonb)) r,
       jsonb_array_elements(coalesce(r->'items', '[]'::jsonb))
         with ordinality as t(i, ord);

  insert into public.payments
    (id, party_type, party_id, party_name, bill_id, bill_no, date, amount,
     mode, note, return_id, created_by, created_by_name)
  select public.backup_uuid(e->>'id'), e->>'partyType',
         public.backup_uuid(e->>'partyId'), e->>'partyName',
         public.backup_uuid(e->>'billId'), e->>'billNo', (e->>'date')::date,
         (e->>'amount')::numeric, coalesce(nullif(e->>'mode', ''), 'Cash'),
         coalesce(e->>'note', ''),
         case when e->>'returnId' is null then null
              else public.backup_uuid(e->>'returnId') end,
         v_me.id, ''
  from jsonb_array_elements(coalesce(p_state->'payments', '[]'::jsonb)) e;

  insert into public.stock_movements
    (id, product_id, date, type, qty, ref, note, balance_after, created_by)
  select public.backup_uuid(e->>'id'), public.backup_uuid(e->>'productId'),
         (e->>'date')::date, e->>'type', (e->>'qty')::numeric,
         coalesce(e->>'ref', ''), coalesce(e->>'note', ''),
         (e->>'balanceAfter')::numeric, v_me.id
  from jsonb_array_elements(coalesce(p_state->'movements', '[]'::jsonb)) e;

  insert into public.movement_rates (movement_id, rate)
  select public.backup_uuid(e->>'id'), (e->>'rate')::numeric
  from jsonb_array_elements(coalesce(p_state->'movements', '[]'::jsonb)) e
  where e->>'rate' is not null;

  update public.shop_settings set
    shop_name = coalesce(nullif(v_settings->>'shopName', ''), shop_name),
    phone = coalesce(v_settings->>'phone', phone),
    address = coalesce(v_settings->>'address', address),
    gstin = coalesce(v_settings->>'gstin', gstin),
    invoice_prefix = coalesce(nullif(v_settings->>'invoicePrefix', ''), invoice_prefix),
    default_low_stock = coalesce((v_settings->>'defaultLowStock')::numeric, default_low_stock),
    next_bill_seq = greatest(
      coalesce((v_settings->>'nextBillSeq')::int, next_bill_seq), 1,
      coalesce((select max((regexp_match(bill_no, '(\d+)$'))[1]::int) + 1
                from public.sales
                where bill_no like coalesce(nullif(v_settings->>'invoicePrefix', ''), invoice_prefix) || '%'), 1)
    ),
    next_estimate_seq = greatest(
      coalesce((v_settings->>'nextEstimateSeq')::int, next_estimate_seq), 1,
      coalesce((select max((regexp_match(estimate_no, '(\d+)$'))[1]::int) + 1
                from public.estimates), 1)
    ),
    next_return_seq = greatest(
      coalesce((v_settings->>'nextReturnSeq')::int, next_return_seq), 1,
      coalesce((select max((regexp_match(return_no, '(\d+)$'))[1]::int) + 1
                from public.sales_returns), 1)
    ),
    receipt_size = case when v_settings->>'receiptSize' in ('a4','80mm','58mm')
                        then v_settings->>'receiptSize' else receipt_size end,
    last_backup_at = (v_settings->>'lastBackupAt')::date,
    setup_dismissed = coalesce((v_settings->>'setupDismissed')::boolean, setup_dismissed)
  where id = 1;
end;
$$;

-- Realtime for the new tables (owner phone sees counter returns live).
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array[
      'sales_returns','sales_return_items','sales_return_item_costs'
    ]
    loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- Verify: tables exist, return sequence ready, cost table owner-only.
select
  (select count(*) from public.sales_returns) as sales_returns,
  (select next_return_seq from public.shop_settings where id = 1) as next_return_seq,
  (select count(*) from pg_policies
   where schemaname = 'public' and tablename = 'sales_return_item_costs'
     and policyname = 'sales_return_item_costs_owner') as cost_policy_owner_only;
