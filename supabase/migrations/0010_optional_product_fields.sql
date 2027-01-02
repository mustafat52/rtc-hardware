-- RTC Hardware 0010: no Add Product field is compulsory.
--
-- Staff may not know every detail, but adding stock is important:
-- name, code, category, unit, selling price, opening qty and opening
-- price may all be left blank. Blank/0 shows as a dash on the product
-- card and can be filled later from Edit Product. Duplicate check
-- applies only when a code is entered; blank codes never clash.
--
-- Run ONCE after 0009 on a database that already ran an older 0001.
-- Fresh projects run the current 0001 only (this is folded into it).
-- Idempotent: safe to re-run. Changes no existing products.

-- Relax the old compulsory constraints/defaults on products.
alter table public.products
  alter column name set default '',
  alter column category set default '',
  alter column selling_price set default 0;
do $$
declare
  v_con record;
begin
  for v_con in
    select conname, pg_get_constraintdef(oid) as def
    from pg_constraint
    where conrelid = 'public.products'::regclass and contype = 'c'
  loop
    if (v_con.def ilike '%length%' and v_con.def ilike '%name%')
       or v_con.def ilike '%selling_price > %' then
      execute format('alter table public.products drop constraint %I', v_con.conname);
    end if;
  end loop;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.products'::regclass
      and conname = 'products_selling_price_nonnegative'
  ) then
    alter table public.products
      add constraint products_selling_price_nonnegative
      check (selling_price >= 0);
  end if;
end;
$$;

create or replace function public.ensure_product_category()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_category text;
begin
  new.code := trim(coalesce(new.code, ''));
  new.name := trim(coalesce(new.name, ''));
  new.brand := trim(coalesce(new.brand, ''));
  new.unit := coalesce(nullif(trim(new.unit), ''), 'pcs');
  if trim(coalesce(new.category, '')) = '' then
    v_category := '';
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

create or replace function public.fill_item_product_name()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text;
  v_code text;
begin
  if trim(coalesce(new.product_name, '')) = '' then
    select name, code into v_name, v_code
    from public.products where id = new.product_id;
    new.product_name := coalesce(
      nullif(trim(coalesce(v_name, '')), ''),
      case when trim(coalesce(v_code, '')) <> ''
           then 'Code ' || trim(v_code) else '—' end);
  end if;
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
  -- Nothing is compulsory (name/code/category/price may be blank,
  -- shown as a dash and filled later); only negatives are stopped.
  if coalesce(p_selling_price, 0) < 0 then
    raise exception 'Selling price cannot be negative';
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

  -- Existing category or blank (see ensure_product_category trigger):
  -- Add Product picks from the list or leaves it blank; it never
  -- creates a category.
  if trim(coalesce(p_category, '')) = '' then
    v_category := '';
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
    (coalesce(trim(p_name), ''), coalesce(trim(p_code), ''), v_category,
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

create or replace function public.import_products(p_rows jsonb, p_mode text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_row jsonb;
  v_existing public.products;
  v_code text;
  v_added int := 0;
  v_updated int := 0;
  v_skipped int := 0;
  v_errors jsonb := '[]'::jsonb;
  v_seen text[] := '{}';
  v_delta numeric;
  v_movement uuid;
  v_product_id uuid;
begin
  v_me := public.require_owner();
  if p_mode not in ('skip', 'update') then
    raise exception 'Choose skip or update for duplicate codes';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'No product rows found in the file';
  end if;

  for v_row in select * from jsonb_array_elements(p_rows) loop
    begin
      -- No column is compulsory: blank name/code/category/price
      -- import as blank (dash on the card, filled later).
      if coalesce((v_row->>'sellingPrice')::numeric, 0) < 0 then
        raise exception 'Selling price cannot be negative';
      end if;
      -- A legacy 'lowStockQty' in old sheets is ignored on purpose.
      if coalesce((v_row->>'openingStock')::numeric, 0) < 0
         or coalesce((v_row->>'openingCost')::numeric, 0) < 0 then
        raise exception 'Stock / cost cannot be negative';
      end if;
      v_code := trim(coalesce(v_row->>'code', ''));
      if v_code <> '' and lower(v_code) = any (v_seen) then
        raise exception 'Code % appears twice in this file', v_code;
      end if;
      if v_code <> '' then v_seen := v_seen || lower(v_code); end if;

      if trim(coalesce(v_row->>'category', '')) <> '' then
        insert into public.categories (name, created_by)
        values (trim(v_row->>'category'), v_me.id)
        on conflict do nothing;
      end if;

      v_existing := null;
      if v_code <> '' then
        select * into v_existing from public.products
        where lower(trim(code)) = lower(v_code)
        order by created_at limit 1 for update;
      end if;

      if v_existing.id is not null and p_mode = 'skip' then
        v_skipped := v_skipped + 1;
      elsif v_existing.id is not null and p_mode = 'update' then
        v_delta := round(coalesce((v_row->>'openingStock')::numeric, 0) - v_existing.stock, 2);
        -- Blank cells never wipe details already known.
        update public.products set
          name = coalesce(nullif(trim(v_row->>'name'), ''), v_existing.name),
          category = coalesce(nullif(trim(v_row->>'category'), ''), v_existing.category),
          brand = coalesce(nullif(trim(v_row->>'brand'), ''), v_existing.brand),
          unit = coalesce(nullif(trim(v_row->>'unit'), ''), v_existing.unit),
          selling_price = case when coalesce((v_row->>'sellingPrice')::numeric, 0) > 0
                               then (v_row->>'sellingPrice')::numeric
                               else v_existing.selling_price end,
          stock = coalesce((v_row->>'openingStock')::numeric, 0),
          archived = false, updated_at = now()
        where id = v_existing.id;
        insert into public.product_costs (product_id, opening_stock, opening_cost, avg_cost)
        values (v_existing.id,
                coalesce((v_row->>'openingStock')::numeric, 0),
                coalesce((v_row->>'openingCost')::numeric, 0),
                coalesce((v_row->>'openingCost')::numeric, 0))
        on conflict (product_id) do update set
          -- Preserve original opening baseline; sheet qty is applied as
          -- an adjustment movement so the stock formula always holds.
          avg_cost = case when excluded.opening_cost > 0
                          then excluded.opening_cost
                          else public.product_costs.avg_cost end,
          updated_at = now();
        if v_delta <> 0 then
          insert into public.stock_movements
            (product_id, date, type, qty, ref, note, balance_after, created_by)
          values (v_existing.id, current_date, 'adjustment', v_delta,
                  'CSV import', 'Stock set from import sheet',
                  coalesce((v_row->>'openingStock')::numeric, 0), v_me.id)
          returning id into v_movement;
          if coalesce((v_row->>'openingCost')::numeric, 0) > 0 then
            insert into public.movement_rates (movement_id, rate)
            values (v_movement, (v_row->>'openingCost')::numeric);
          end if;
        end if;
        v_updated := v_updated + 1;
      else
        v_product_id := public.create_product(
          coalesce(trim(v_row->>'name'), ''), v_code,
          coalesce(trim(v_row->>'category'), ''),
          coalesce(trim(v_row->>'brand'), ''),
          coalesce(nullif(trim(v_row->>'unit'), ''), 'pcs'),
          coalesce((v_row->>'sellingPrice')::numeric, 0),
          coalesce((v_row->>'openingStock')::numeric, 0),
          coalesce((v_row->>'openingCost')::numeric, 0)
        );
        v_added := v_added + 1;
      end if;
    exception when others then
      v_errors := v_errors || jsonb_build_object(
        'rowNumber', coalesce((v_row->>'rowNumber')::int, 0),
        'name', coalesce(v_row->>'name', ''),
        'error', sqlerrm
      );
    end;
  end loop;

  return jsonb_build_object(
    'added', v_added, 'updated', v_updated,
    'skipped', v_skipped, 'errors', v_errors
  );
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
  select distinct trim(e->>'category'), v_me.id
  from jsonb_array_elements(p_state->'products') e
  where trim(coalesce(e->>'category', '')) <> ''
  on conflict do nothing;
  insert into public.categories (name, created_by)
  select trim(e #>> '{}'), v_me.id
  from jsonb_array_elements(coalesce(p_state->'categories', '[]'::jsonb)) e
  where trim(e #>> '{}') <> ''
  on conflict do nothing;

  insert into public.products
    (id, name, code, category, brand, unit, selling_price, stock,
     low_stock_qty, archived, created_by)
  select public.backup_uuid(e->>'id'), coalesce(e->>'name', ''),
         coalesce(e->>'code', ''), coalesce(e->>'category', ''),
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

-- Product trigger (blank category stays blank) is recreated above;
-- make sure it is attached, and bill lines for a blank-name product
-- snapshot its code (or a dash) so printed bills identify the item.
drop trigger if exists trg_products_category on public.products;
create trigger trg_products_category
before insert or update of category, code, name, brand, unit
on public.products
for each row execute function public.ensure_product_category();

drop trigger if exists trg_sale_items_name on public.sale_items;
create trigger trg_sale_items_name
before insert on public.sale_items
for each row execute function public.fill_item_product_name();
drop trigger if exists trg_purchase_items_name on public.purchase_items;
create trigger trg_purchase_items_name
before insert on public.purchase_items
for each row execute function public.fill_item_product_name();
drop trigger if exists trg_estimate_items_name on public.estimate_items;
create trigger trg_estimate_items_name
before insert on public.estimate_items
for each row execute function public.fill_item_product_name();
drop trigger if exists trg_sales_return_items_name on public.sales_return_items;
create trigger trg_sales_return_items_name
before insert on public.sales_return_items
for each row execute function public.fill_item_product_name();

revoke all on function public.ensure_product_category() from public, anon, authenticated;
revoke all on function public.fill_item_product_name() from public, anon, authenticated;

-- Verify: compulsory checks gone, blank category/price allowed.
select
  (select count(*) from pg_constraint
    where conrelid = 'public.products'::regclass and contype = 'c'
      and ((pg_get_constraintdef(oid) ilike '%length%' and pg_get_constraintdef(oid) ilike '%name%')
           or pg_get_constraintdef(oid) ilike '%selling_price > %'))
    as compulsory_checks_left,
  (select count(*) from public.products where category = '')
    as products_with_blank_category;
