-- RTC Hardware upgrade 0005: "invoice" becomes "order", prefix ORD-
-- Run ONCE only if an earlier 0001 was already run on this Supabase
-- project (order: 0003 -> 0004 -> 0005). Fresh project: skip this —
-- run the current 0001 only (it already includes everything below).
-- Safe to re-run.
--
-- The client does not want "invoice" or the INV prefix anywhere:
-- every bill is an ORDER and new order numbers look like ORD-0001.
-- 1) Order prefix: changed to ORD- ONLY if it is still the old
--    default (INV- or INV). A prefix the owner customised to
--    something else is left exactly as it is.
-- 2) Already-issued bill numbers are NOT renumbered — history stays
--    as printed. The number sequence continues where it left off,
--    so the next order after INV-0005 is ORD-0006, never a reuse.
-- 3) Stock-movement notes that said Sale/Invoice now say Order, and
--    the sale RPCs below are refreshed (same logic as current 0001)
--    so future notes and error messages say "order" too.
-- Estimate numbering (EST-) is unchanged.

insert into public.shop_settings (id) values (1) on conflict (id) do nothing;

-- 1) Old default prefix -> ORD- (custom prefixes untouched).
update public.shop_settings
set invoice_prefix = 'ORD-'
where id = 1 and upper(trim(invoice_prefix)) in ('INV-', 'INV');

-- Future settings rows default to ORD- too.
alter table public.shop_settings
  alter column invoice_prefix set default 'ORD-';

-- 3a) Existing movement notes: Sale/Invoice -> Order.
update public.stock_movements
set ref = regexp_replace(ref, '^(Void sale|Sale|Invoice deleted|Invoice edited) ',
                         case when ref like 'Void sale %' then 'Void order '
                              when ref like 'Invoice deleted %' then 'Order deleted '
                              when ref like 'Invoice edited %' then 'Order edited '
                              else 'Order ' end)
where ref like 'Sale %' or ref like 'Void sale %'
   or ref like 'Invoice deleted %' or ref like 'Invoice edited %';

-- 3b) Refreshed RPCs (identical logic to current 0001; wording only).
create or replace function public.create_sale(
  p_customer_name text, p_customer_phone text, p_date date,
  p_items jsonb, p_discount numeric, p_paid numeric, p_payment_mode text,
  p_estimate_id uuid default null, p_price_basis text default null,
  p_request_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_customer public.customers;
  v_customer_id uuid := null;
  v_phone text;
  v_customer_name text;
  v_row record;
  v_product public.products;
  v_avg numeric;
  v_subtotal numeric := 0;
  v_discount numeric := coalesce(p_discount, 0);
  v_paid numeric := coalesce(p_paid, 0);
  v_total numeric;
  v_sale_id uuid;
  v_sale_item_id uuid;
  v_bill_no text;
  v_prefix text;
  v_seq int;
  v_movement uuid;
  v_estimate public.estimates;
  v_payload jsonb := jsonb_build_object(
    'customerName', p_customer_name, 'customerPhone', p_customer_phone,
    'date', p_date, 'items', p_items, 'discount', p_discount,
    'paid', p_paid, 'paymentMode', p_payment_mode,
    'estimateId', p_estimate_id, 'priceBasis', p_price_basis);
  v_existing jsonb;
begin
  v_me := public.require_active();
  v_existing := public.idempotency_lookup(p_request_id, 'create_sale', v_payload);
  if v_existing is not null then return v_existing; end if;
  if p_estimate_id is not null then
    select * into v_estimate from public.estimates
    where id = p_estimate_id for update;
    if not found then raise exception 'Estimate not found'; end if;
    if v_estimate.status = 'converted' then
      raise exception 'This estimate is already converted to order %',
        coalesce(v_estimate.converted_bill_no, '');
    end if;
    if v_estimate.status = 'cancelled' then
      raise exception 'This estimate is cancelled and cannot be converted';
    end if;
    if public.normalize_party_phone(p_customer_phone) <> public.normalize_party_phone(v_estimate.customer_phone) then
      raise exception 'This estimate belongs to a different customer mobile number. Convert it for the same customer, or make a new order.';
    end if;
    if coalesce(p_price_basis, 'estimate') not in ('estimate', 'current') then
      raise exception 'Choose estimate rates or current rates';
    end if;
  end if;
  -- Customer is identified by mobile number; name is optional.
  -- No anonymous/walk-in bills.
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

  -- Lock products (sorted) so two phones cannot oversell the same stock.
  perform 1 from public.products p
  where p.id in (select (e->>'productId')::uuid from jsonb_array_elements(p_items) e)
  order by p.id for update;
  if (select count(distinct (e->>'productId')) from jsonb_array_elements(p_items) e)
     <> (select count(*) from public.products p
         where p.id in (select (e->>'productId')::uuid from jsonb_array_elements(p_items) e)) then
    raise exception 'One of the selected products no longer exists';
  end if;

  -- Merge identical product+rate rows; validate qty/rate/stock in total.
  for v_row in
    select (e->>'productId')::uuid as product_id,
           (e->>'rate')::numeric as rate,
           sum((e->>'qty')::numeric) as qty
    from jsonb_array_elements(p_items) e
    group by 1, 2
  loop
    select * into v_product from public.products where id = v_row.product_id;
    if v_product.archived then
      raise exception '% is removed from the product list', v_product.name;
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
    from jsonb_array_elements(p_items) e
    group by 1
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
  v_customer_id := v_customer.id;
  v_customer_name := v_customer.name;

  -- Bill number: settings row lock makes the sequence race-free. Skip
  -- numbers already present after a prefix change/restore.
  loop
    update public.shop_settings
    set next_bill_seq = next_bill_seq + 1
    where id = 1
    returning invoice_prefix, next_bill_seq - 1 into v_prefix, v_seq;
    v_bill_no := v_prefix || lpad(v_seq::text, 4, '0');
    exit when not exists (select 1 from public.sales where bill_no = v_bill_no);
  end loop;

  insert into public.sales
    (bill_no, customer_id, customer_name, customer_phone, date, subtotal,
     discount, total, paid, payment_mode, created_by, created_by_name,
     estimate_id)
  values
    (v_bill_no, v_customer_id, v_customer_name,
     v_phone, coalesce(p_date, current_date),
     v_subtotal, v_discount, v_total, v_paid,
     coalesce(p_payment_mode, 'Cash'), v_me.id, v_me.username,
     p_estimate_id)
  returning id into v_sale_id;

  for v_row in
    select (e->>'productId')::uuid as product_id,
           (e->>'rate')::numeric as rate,
           sum((e->>'qty')::numeric) as qty
    from jsonb_array_elements(p_items) e
    group by 1, 2
    order by 1
  loop
    select * into v_product from public.products where id = v_row.product_id;
    select coalesce(avg_cost, 0) into v_avg
    from public.product_costs where product_id = v_row.product_id;
    v_avg := coalesce(v_avg, 0);

    insert into public.sale_items (sale_id, product_id, product_name, qty, rate, amount)
    values (v_sale_id, v_product.id, v_product.name, v_row.qty, v_row.rate,
            round(v_row.qty * v_row.rate, 2))
    returning id into v_sale_item_id;
    -- Cost snapshot: owner-only table, employee token cannot read it back.
    insert into public.sale_item_costs (sale_item_id, product_id, avg_cost)
    values (v_sale_item_id, v_product.id, v_avg);

    update public.products
    set stock = round(stock - v_row.qty, 2), updated_at = now()
    where id = v_product.id
    returning * into v_product;

    insert into public.stock_movements
      (product_id, date, type, qty, ref, note, balance_after, created_by)
    values (v_product.id, coalesce(p_date, current_date), 'sale', -v_row.qty,
            'Order ' || v_bill_no, '', v_product.stock, v_me.id)
    returning id into v_movement;
    insert into public.movement_rates (movement_id, rate) values (v_movement, v_row.rate);
  end loop;

  if p_estimate_id is not null then
    update public.estimates set
      status = 'converted',
      converted_sale_id = v_sale_id,
      converted_bill_no = v_bill_no,
      conversion_basis = coalesce(p_price_basis, 'estimate'),
      updated_at = now()
    where id = p_estimate_id;
  end if;

  perform public.idempotency_store(
    p_request_id, 'create_sale', v_payload,
    jsonb_build_object('id', v_sale_id, 'billNo', v_bill_no), v_me.id);
  return jsonb_build_object('id', v_sale_id, 'billNo', v_bill_no);
end;
$$;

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

create or replace function public.delete_estimate(p_estimate_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare v_estimate public.estimates;
begin
  perform public.require_owner();
  select * into v_estimate from public.estimates
  where id = p_estimate_id for update;
  if not found then raise exception 'Estimate not found'; end if;
  if v_estimate.status = 'converted' then
    raise exception 'This estimate became order % and cannot be deleted. The order stays as the record.',
      coalesce(v_estimate.converted_bill_no, '');
  end if;
  delete from public.estimates where id = p_estimate_id;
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

-- Verify: prefix is ORD- (or the owner's custom prefix, unchanged),
-- and how many old INV- numbers remain in history (kept as printed).
select invoice_prefix as order_prefix, next_bill_seq,
       (select count(*) from public.sales where bill_no like 'INV-%')
         as old_inv_numbers_kept_in_history
from public.shop_settings where id = 1;
