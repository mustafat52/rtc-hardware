-- ============================================================================
-- Hardware Store System — 0001 secure backend
-- Supabase Postgres + Auth + Row Level Security.
--
-- Run this ONCE in a FRESH Supabase project (SQL Editor). See
-- supabase/SETUP.md for the full click-by-click setup.
-- If you previously ran the old draft supabase/schema.sql in a project with
-- data you care about, do NOT run this over it — create a fresh project.
-- (Cost columns from that draft are migrated into owner-only tables below
-- where possible, but the old draft had no real auth/users to preserve.)
--
-- Security model in one paragraph:
--   * Every table has RLS. Anonymous users get nothing.
--   * Cost/profit data lives in OWNER-ONLY tables (product_costs,
--     sale_item_costs, movement_rates). An employee's API token simply
--     cannot read average purchase price, opening cost, sale cost
--     snapshots or stock value — it is not just hidden in the UI.
--   * Bills, stock and dues change only through atomic RPC functions
--     (create_sale, create_purchase, void_*, record_payment,
--     adjust_stock). Direct INSERT/UPDATE/DELETE on those tables is
--     revoked, totals are computed server-side, overselling is rejected
--     in the database even if two phones bill at the same moment.
--   * Deactivated employees lose access immediately (every policy and
--     RPC checks profiles.active).
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique
    check (username = lower(username) and username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
  display_name text not null default '',
  role text not null check (role in ('owner', 'employee')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
-- Old draft schema used `name`; carry it over if present.
alter table public.profiles add column if not exists display_name text not null default '';
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'profiles' and column_name = 'name') then
    execute 'update public.profiles set display_name = name where display_name = ''''';
  end if;
end $$;

-- ---------------------------------------------------------------- settings
create table if not exists public.shop_settings (
  id int primary key default 1 check (id = 1),
  shop_name text not null default 'RTC Hardware',
  phone text not null default '',
  address text not null default '',
  gstin text not null default '',
  invoice_prefix text not null default 'ORD-',
  -- Shop-wide low-stock threshold: product is low when stock <= this.
  -- Owner changes it in Settings; there is no per-product alert qty.
  default_low_stock numeric(12,2) not null default 10 check (default_low_stock >= 0),
  next_bill_seq int not null default 1 check (next_bill_seq >= 1),
  next_estimate_seq int not null default 1 check (next_estimate_seq >= 1),
  next_return_seq int not null default 1 check (next_return_seq >= 1),
  receipt_size text not null default 'a4' check (receipt_size in ('a4', '80mm', '58mm')),
  last_backup_at date,
  setup_dismissed boolean not null default false,
  backup_nudge_dismissed_until date
);
alter table public.shop_settings add column if not exists next_estimate_seq int not null default 1;
alter table public.shop_settings add column if not exists receipt_size text not null default 'a4';
alter table public.shop_settings add column if not exists last_backup_at date;
alter table public.shop_settings add column if not exists setup_dismissed boolean not null default false;
alter table public.shop_settings add column if not exists backup_nudge_dismissed_until date;
insert into public.shop_settings (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------- products
-- NOTE: no cost columns here. Costs are in product_costs (owner-only).
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  -- No product detail is compulsory: staff may not know name/code/
  -- category/price yet, but the stock must still go in. Blank/0
  -- shows as a dash on the card and can be filled later via Edit.
  name text not null default '',
  code text not null default '',
  category text not null default '',
  brand text not null default '',
  unit text not null default 'pcs',
  selling_price numeric(12,2) not null default 0 check (selling_price >= 0),
  stock numeric(12,2) not null default 0 check (stock >= 0),
  -- Deprecated per-product alert column, kept for compatibility only.
  -- Nothing reads it; shop_settings.default_low_stock is the only rule.
  low_stock_qty numeric(12,2) not null default 10 check (low_stock_qty >= 0),
  archived boolean not null default false,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.product_costs (
  product_id uuid primary key references public.products (id) on delete cascade,
  opening_stock numeric(12,2) not null default 0 check (opening_stock >= 0),
  opening_cost numeric(12,2) not null default 0 check (opening_cost >= 0),
  avg_cost numeric(12,2) not null default 0 check (avg_cost >= 0),
  updated_at timestamptz not null default now()
);

-- If the old draft schema put costs on products, move them owner-side, then drop.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'products' and column_name = 'avg_cost') then
    execute $q$
      insert into public.product_costs (product_id, opening_stock, opening_cost, avg_cost)
      select id,
             coalesce(opening_stock, 0), coalesce(opening_cost, 0), coalesce(avg_cost, 0)
      from public.products
      on conflict (product_id) do nothing
    $q$;
    execute 'alter table public.products drop column avg_cost';
    execute 'alter table public.products drop column if exists opening_cost';
    execute 'alter table public.products drop column if exists opening_stock';
  end if;
end $$;

-- ---------------------------------------------------------------- categories
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  sort_order int not null default 999,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
alter table public.categories
  add column if not exists sort_order int not null default 999;
create unique index if not exists idx_categories_name_lower
  on public.categories (lower(name));
-- RTC Hardware categories, exact spelling and order (1 Jan 2027).
insert into public.categories (name, sort_order) values
  ('Asian paints', 1), ('Birla opus', 2), ('F cpvc', 3), ('F upvc', 4),
  ('K cpvc', 5), ('K upvc', 6), ('KING', 7), ('ASTRAL', 8),
  ('PIDILITE', 9), ('LOCK', 10), ('DEEP PAINTS', 11), ('AQ', 12),
  ('BIRLA', 13), ('BRUSH', 14)
on conflict do nothing;
update public.categories c set sort_order = v.sort_order, name = v.name
from (values
  ('Asian paints', 1), ('Birla opus', 2), ('F cpvc', 3), ('F upvc', 4),
  ('K cpvc', 5), ('K upvc', 6), ('KING', 7), ('ASTRAL', 8),
  ('PIDILITE', 9), ('LOCK', 10), ('DEEP PAINTS', 11), ('AQ', 12),
  ('BIRLA', 13), ('BRUSH', 14)
) as v(name, sort_order)
where lower(c.name) = lower(v.name);

-- ---------------------------------------------------------------- parties
create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  -- Parties are identified by mobile number: unique, 10-digit normalised.
  phone text not null default '' check (phone = '' or phone ~ '^[6-9][0-9]{9}$'),
  address text not null default '',
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  phone text not null default '' check (phone = '' or phone ~ '^[6-9][0-9]{9}$'),
  address text not null default '',
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- purchases
create table if not exists public.purchases (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid references public.suppliers (id),
  supplier_name text not null,
  date date not null default current_date,
  bill_no text not null default '-',
  subtotal numeric(12,2) not null default 0 check (subtotal >= 0),
  discount numeric(12,2) not null default 0 check (discount >= 0 and discount <= subtotal),
  total numeric(12,2) not null default 0 check (total >= 0),
  paid numeric(12,2) not null default 0 check (paid >= 0 and paid <= total),
  payment_mode text not null default 'Cash'
    check (payment_mode in ('Cash', 'UPI', 'Card', 'Bank Transfer', 'Credit')
           and (paid = 0 or payment_mode <> 'Credit')),
  status text not null default 'active' check (status in ('active', 'void', 'deleted')),
  created_by uuid references public.profiles (id),
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  voided_by uuid references public.profiles (id),
  voided_at timestamptz,
  edited_at timestamptz,
  deleted_at timestamptz
);

create table if not exists public.purchase_items (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  purchase_id uuid not null references public.purchases (id) on delete cascade,
  product_id uuid references public.products (id),
  product_name text not null,
  qty numeric(12,2) not null check (qty > 0),
  rate numeric(12,2) not null check (rate >= 0),
  amount numeric(12,2) not null check (amount >= 0)
);

-- ---------------------------------------------------------------- sales
create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  bill_no text not null unique,
  customer_id uuid references public.customers (id),
  customer_name text not null default 'Walk-in customer',
  customer_phone text not null default '',
  date date not null default current_date,
  subtotal numeric(12,2) not null default 0 check (subtotal >= 0),
  discount numeric(12,2) not null default 0 check (discount >= 0 and discount <= subtotal),
  total numeric(12,2) not null default 0 check (total >= 0),
  paid numeric(12,2) not null default 0 check (paid >= 0 and paid <= total),
  payment_mode text not null default 'Cash'
    check (payment_mode in ('Cash', 'UPI', 'Card', 'Bank Transfer', 'Credit')
           and (paid = 0 or payment_mode <> 'Credit')),
  status text not null default 'active' check (status in ('active', 'void', 'deleted')),
  created_by uuid references public.profiles (id),
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  voided_by uuid references public.profiles (id),
  voided_at timestamptz,
  edited_at timestamptz,
  deleted_at timestamptz,
  estimate_id uuid
);

-- NOTE: no avg_cost here. Cost snapshots are in sale_item_costs (owner-only).
create table if not exists public.sale_items (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  sale_id uuid not null references public.sales (id) on delete cascade,
  product_id uuid references public.products (id),
  product_name text not null,
  qty numeric(12,2) not null check (qty > 0),
  rate numeric(12,2) not null check (rate >= 0),
  amount numeric(12,2) not null check (amount >= 0)
);

create table if not exists public.sale_item_costs (
  sale_item_id uuid primary key references public.sale_items (id) on delete cascade,
  product_id uuid references public.products (id),
  avg_cost numeric(12,2) not null default 0 check (avg_cost >= 0)
);

do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'sale_items' and column_name = 'avg_cost') then
    execute $q$
      insert into public.sale_item_costs (sale_item_id, product_id, avg_cost)
      select id, product_id, coalesce(avg_cost, 0) from public.sale_items
      on conflict (sale_item_id) do nothing
    $q$;
    execute 'alter table public.sale_items drop column avg_cost';
  end if;
end $$;

-- ---------------------------------------------------------------- estimates
-- No cost fields anywhere in estimates: employees can create/view them.
create table if not exists public.estimates (
  id uuid primary key default gen_random_uuid(),
  estimate_no text not null unique,
  customer_id uuid references public.customers (id),
  customer_name text not null,
  customer_phone text not null check (customer_phone ~ '^[6-9][0-9]{9}$'),
  date date not null default current_date,
  validity_days int not null default 7 check (validity_days >= 1),
  subtotal numeric(12,2) not null default 0 check (subtotal >= 0),
  discount numeric(12,2) not null default 0 check (discount >= 0 and discount <= subtotal),
  total numeric(12,2) not null default 0 check (total >= 0),
  status text not null default 'open' check (status in ('open','converted','cancelled')),
  converted_sale_id uuid references public.sales (id),
  converted_bill_no text,
  conversion_basis text check (conversion_basis in ('estimate','current')),
  created_by uuid references public.profiles (id),
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz
);

create table if not exists public.estimate_items (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  estimate_id uuid not null references public.estimates (id) on delete cascade,
  product_id uuid references public.products (id),
  product_name text not null,
  qty numeric(12,2) not null check (qty > 0),
  rate numeric(12,2) not null check (rate >= 0),
  amount numeric(12,2) not null check (amount >= 0)
);
create index if not exists idx_estimates_date on public.estimates (date);
create index if not exists idx_estimates_customer on public.estimates (customer_id);
create index if not exists idx_estimate_items_estimate on public.estimate_items (estimate_id);

-- ---------------------------------------------------------------- expenses / payments / movements
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  date date not null default current_date,
  category text not null check (length(trim(category)) > 0),
  amount numeric(12,2) not null check (amount > 0),
  payment_mode text not null default 'Cash'
    check (payment_mode in ('Cash', 'UPI', 'Card', 'Bank Transfer')),
  note text not null default '',
  created_by uuid references public.profiles (id),
  created_by_name text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  party_type text not null check (party_type in ('supplier', 'customer')),
  party_id uuid not null,
  party_name text not null,
  bill_id uuid not null,
  bill_no text not null,
  date date not null default current_date,
  amount numeric(12,2) not null check (amount > 0),
  mode text not null default 'Cash'
    check (mode in ('Cash', 'UPI', 'Card', 'Bank Transfer',
                    'Sales Return', 'Customer Advance')),
  note text not null default '',
  return_id uuid,
  created_by uuid references public.profiles (id),
  created_by_name text not null default '',
  created_at timestamptz not null default now()
);

-- NOTE: no rate here (opening/purchase rates are cost data).
-- Rates live in movement_rates (owner-only); the UI never shows them.
create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id),
  date date not null default current_date,
  type text not null check (type in ('opening','purchase','sale','adjustment','void-purchase','void-sale','sales-return','void-sales-return')),
  qty numeric(12,2) not null,
  ref text not null default '',
  note text not null default '',
  balance_after numeric(12,2) not null,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create table if not exists public.movement_rates (
  movement_id uuid primary key references public.stock_movements (id) on delete cascade,
  rate numeric(12,2) check (rate is null or rate >= 0)
);

create index if not exists idx_purchases_date on public.purchases (date);
create index if not exists idx_purchases_supplier on public.purchases (supplier_id);
create index if not exists idx_sales_date on public.sales (date);
create index if not exists idx_sales_customer on public.sales (customer_id);
create index if not exists idx_expenses_date on public.expenses (date);
create index if not exists idx_purchase_items_purchase on public.purchase_items (purchase_id);
create index if not exists idx_purchase_items_product on public.purchase_items (product_id);
create index if not exists idx_sale_items_sale on public.sale_items (sale_id);
create index if not exists idx_sale_items_product on public.sale_items (product_id);
create index if not exists idx_movements_product on public.stock_movements (product_id, created_at);
create index if not exists idx_payments_bill on public.payments (bill_id);
create index if not exists idx_payments_party on public.payments (party_type, party_id);
create index if not exists idx_suppliers_name_lower on public.suppliers (lower(name));
create index if not exists idx_customers_name_lower on public.customers (lower(name));
create unique index if not exists idx_suppliers_phone_unique
  on public.suppliers (phone) where phone <> '';
create unique index if not exists idx_customers_phone_unique
  on public.customers (phone) where phone <> '';
-- Numeric codes are how staff bill: one non-blank code = one product.
create unique index if not exists idx_products_code_unique
  on public.products (lower(trim(code))) where trim(code) <> '';
create index if not exists idx_purchase_items_seq on public.purchase_items (seq);
create index if not exists idx_sale_items_seq on public.sale_items (seq);
create index if not exists idx_estimate_items_seq on public.estimate_items (seq);

-- One row per client form-save attempt. If the network drops after the
-- server saved, retrying the same form returns the original result
-- instead of creating a duplicate bill/payment/expense.
create table if not exists public.idempotency_keys (
  request_id uuid primary key,
  operation text not null,
  payload_hash text not null,
  result jsonb not null default '{}'::jsonb,
  actor_id uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

-- ================================================================ helpers
-- security definer + pinned search_path; fully qualified names throughout.

create or replace function public.current_profile()
returns public.profiles
language sql stable security definer set search_path = ''
as $$
  select p.* from public.profiles p where p.id = auth.uid();
$$;

create or replace function public.is_active_user() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.active
  );
$$;

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active and p.role = 'owner'
  );
$$;

create or replace function public.current_username() returns text
language sql stable security definer set search_path = ''
as $$
  select p.username from public.profiles p where p.id = auth.uid() and p.active;
$$;

create or replace function public.require_active() returns public.profiles
language plpgsql stable security definer set search_path = ''
as $$
declare v_profile public.profiles;
begin
  select p.* into v_profile from public.profiles p where p.id = auth.uid();
  if v_profile.id is null then
    raise exception 'This login is not set up for the shop system. Ask the owner to create your login.';
  end if;
  if not v_profile.active then
    raise exception 'This login is deactivated. Ask the owner to activate it.';
  end if;
  return v_profile;
end;
$$;

create or replace function public.require_owner() returns public.profiles
language plpgsql stable security definer set search_path = ''
as $$
declare v_profile public.profiles;
begin
  v_profile := public.require_active();
  if v_profile.role <> 'owner' then
    raise exception 'Only the shop owner can do this.';
  end if;
  return v_profile;
end;
$$;

-- Normalise an Indian mobile number to 10 digits; '' when invalid.
-- Accepts +91 / 91 / 0 prefixes, spaces and dashes.
create or replace function public.normalize_party_phone(p_phone text)
returns text
language plpgsql immutable set search_path = ''
as $$
declare v_digits text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
begin
  if coalesce(p_phone, '') ~ '[A-Za-z]' then return ''; end if;
  if length(v_digits) = 12 and left(v_digits, 2) = '91' then
    v_digits := substr(v_digits, 3);
  elsif length(v_digits) = 11 and left(v_digits, 1) = '0' then
    v_digits := substr(v_digits, 2);
  end if;
  if v_digits ~ '^[6-9][0-9]{9}$' then return v_digits; end if;
  return '';
end;
$$;

create or replace function public.idempotency_lookup(
  p_request_id uuid, p_operation text, p_payload jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.idempotency_keys;
  v_hash text := md5(coalesce(p_payload, '{}'::jsonb)::text);
begin
  if p_request_id is null then return null; end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_request_id::text, 0)
  );
  select * into v_row from public.idempotency_keys
  where request_id = p_request_id;
  if not found then return null; end if;
  if v_row.operation <> p_operation or v_row.payload_hash <> v_hash then
    raise exception 'This form may already have been saved with different details. Refresh and check the list before saving again.';
  end if;
  return v_row.result;
end;
$$;

create or replace function public.idempotency_store(
  p_request_id uuid, p_operation text, p_payload jsonb,
  p_result jsonb, p_actor_id uuid
) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_request_id is null then return; end if;
  insert into public.idempotency_keys
    (request_id, operation, payload_hash, result, actor_id)
  values (
    p_request_id, p_operation,
    md5(coalesce(p_payload, '{}'::jsonb)::text),
    coalesce(p_result, '{}'::jsonb), p_actor_id
  )
  on conflict (request_id) do nothing;
end;
$$;

-- Categories are created only by the owner in Manage Categories
-- (create_category RPC), the owner's CSV catalogue import, or backup
-- restore. A product insert/edit may name an EXISTING category or
-- leave it blank (dash on the card, filled later): an unknown name
-- is rejected here, never auto-created, so the employee side cannot
-- invent categories through Add/Edit Product or a direct update.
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

drop trigger if exists trg_products_category on public.products;
create trigger trg_products_category
before insert or update of category, code, name, brand, unit
on public.products
for each row execute function public.ensure_product_category();

-- Bill-line name snapshot for a product whose name was not entered
-- yet: its code identifies it on the printed bill, else a dash.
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

drop trigger if exists trg_sales_return_items_name on public.sales_return_items;
create trigger trg_sales_return_items_name
before insert on public.sales_return_items
for each row execute function public.fill_item_product_name();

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

-- ================================================================ RLS
alter table public.profiles enable row level security;
alter table public.shop_settings enable row level security;
alter table public.products enable row level security;
alter table public.product_costs enable row level security;
alter table public.suppliers enable row level security;
alter table public.customers enable row level security;
alter table public.purchases enable row level security;
alter table public.purchase_items enable row level security;
alter table public.sales enable row level security;
alter table public.sale_items enable row level security;
alter table public.sale_item_costs enable row level security;
alter table public.expenses enable row level security;
alter table public.payments enable row level security;
alter table public.stock_movements enable row level security;
alter table public.movement_rates enable row level security;
alter table public.categories enable row level security;
alter table public.estimates enable row level security;
alter table public.estimate_items enable row level security;
alter table public.idempotency_keys enable row level security;

-- Drop policies from any earlier draft so re-running converges.
do $$
declare r record;
begin
  for r in
    select schemaname, tablename, policyname from pg_policies
    where schemaname = 'public'
      and tablename in ('profiles','shop_settings','products','product_costs',
        'suppliers','customers','purchases','purchase_items','sales',
        'sale_items','sale_item_costs','expenses','payments',
        'stock_movements','movement_rates','categories','estimates','estimate_items','idempotency_keys')
  loop
    execute format('drop policy if exists %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

-- profiles: employee sees only their own row; owner sees all.
-- No INSERT/UPDATE/DELETE policies: logins are managed only by the
-- manage-employee Edge Function (service role) after an owner check.
create policy profiles_select on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_owner());
-- Owner may edit display names only (column grant below); role/active/
-- username changes go through the manage-employee Edge Function.
create policy profiles_update_name on public.profiles
  for update to authenticated
  using (public.is_owner()) with check (public.is_owner());

-- settings: active users read (shop name on bills); only owner writes.
create policy settings_select on public.shop_settings
  for select to authenticated using (public.is_active_user());
create policy settings_update on public.shop_settings
  for update to authenticated
  using (public.is_owner()) with check (public.is_owner());

-- products: active users read; basic-field edits allowed (column grants
-- below stop anyone touching stock/archived directly); creation and
-- archiving go through RPCs.
create policy products_select on public.products
  for select to authenticated using (public.is_active_user());
create policy products_update on public.products
  for update to authenticated
  using (public.is_active_user()) with check (public.is_active_user());

-- OWNER-ONLY cost tables. Employees get zero rows / permission denied.
create policy product_costs_owner on public.product_costs
  for all to authenticated
  using (public.is_owner()) with check (public.is_owner());
create policy sale_item_costs_owner on public.sale_item_costs
  for select to authenticated using (public.is_owner());
create policy movement_rates_owner on public.movement_rates
  for select to authenticated using (public.is_owner());

-- categories: active users read; creation only via the owner-only
-- create_category RPC (Manage Categories), owner CSV import, or
-- owner backup restore. No direct insert grant.
create policy categories_select on public.categories
  for select to authenticated using (public.is_active_user());

-- parties: active users read/add/edit; nobody deletes (history safety).
create policy suppliers_select on public.suppliers
  for select to authenticated using (public.is_active_user());
create policy suppliers_insert on public.suppliers
  for insert to authenticated
  with check (public.is_active_user() and created_by = auth.uid());
create policy suppliers_update on public.suppliers
  for update to authenticated
  using (public.is_owner()) with check (public.is_owner());
create policy customers_select on public.customers
  for select to authenticated using (public.is_active_user());
create policy customers_insert on public.customers
  for insert to authenticated
  with check (public.is_active_user() and created_by = auth.uid());
create policy customers_update on public.customers
  for update to authenticated
  using (public.is_owner()) with check (public.is_owner());

-- bills / payments / movements: read for active users; ALL writes via RPC.
create policy purchases_select on public.purchases
  for select to authenticated using (public.is_active_user());
create policy purchase_items_select on public.purchase_items
  for select to authenticated using (public.is_active_user());
create policy sales_select on public.sales
  for select to authenticated using (public.is_active_user());
create policy sale_items_select on public.sale_items
  for select to authenticated using (public.is_active_user());
create policy payments_select on public.payments
  for select to authenticated using (public.is_active_user());
create policy movements_select on public.stock_movements
  for select to authenticated using (public.is_active_user());
create policy estimates_select on public.estimates
  for select to authenticated using (public.is_active_user());
create policy estimate_items_select on public.estimate_items
  for select to authenticated using (public.is_active_user());

-- expenses: active users read/add/edit; only owner deletes.
create policy expenses_select on public.expenses
  for select to authenticated using (public.is_active_user());
create policy expenses_insert on public.expenses
  for insert to authenticated
  with check (
    public.is_active_user()
    and created_by = auth.uid()
    and created_by_name = public.current_username()
  );
create policy expenses_update on public.expenses
  for update to authenticated
  using (public.is_active_user()) with check (public.is_active_user());
create policy expenses_delete on public.expenses
  for delete to authenticated using (public.is_owner());

-- ================================================================ grants
-- RLS is the second lock; grants are the first. Anonymous gets nothing.
revoke all on all tables in schema public from anon;
revoke all on public.profiles, public.shop_settings, public.products,
  public.product_costs, public.suppliers, public.customers,
  public.purchases, public.purchase_items, public.sales, public.sale_items,
  public.sale_item_costs, public.expenses, public.payments,
  public.stock_movements, public.movement_rates, public.categories,
  public.estimates, public.estimate_items, public.idempotency_keys
from authenticated;

grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;
-- next_bill_seq deliberately NOT updatable: only create_sale increments it.
grant select on public.shop_settings to authenticated;
grant update (shop_name, phone, address, gstin, invoice_prefix,
              default_low_stock, receipt_size, last_backup_at,
              setup_dismissed, backup_nudge_dismissed_until)
  on public.shop_settings to authenticated;

grant select on public.products to authenticated;
-- stock / archived deliberately NOT updatable directly (RPC only).
grant update (name, code, category, brand, unit, selling_price)
  on public.products to authenticated;

grant select, insert, update, delete on public.product_costs to authenticated;
grant select on public.sale_item_costs to authenticated;
grant select on public.movement_rates to authenticated;
grant select on public.categories to authenticated;

grant select, insert on public.suppliers to authenticated;
grant update (name, phone, address) on public.suppliers to authenticated;
grant select, insert on public.customers to authenticated;
grant update (name, phone, address) on public.customers to authenticated;

grant select on public.purchases, public.purchase_items,
  public.sales, public.sale_items, public.payments,
  public.stock_movements, public.estimates, public.estimate_items
to authenticated;

grant select, insert, delete on public.expenses to authenticated;
grant update (date, category, amount, payment_mode, note)
  on public.expenses to authenticated;

-- Helper functions: policies run as the caller, so authenticated needs
-- execute on the read helpers. require_* are internal to definer RPCs.
revoke all on function public.current_profile() from public, anon;
revoke all on function public.is_active_user() from public, anon;
revoke all on function public.is_owner() from public, anon;
revoke all on function public.current_username() from public, anon;
revoke all on function public.require_active() from public, anon, authenticated;
revoke all on function public.require_owner() from public, anon, authenticated;
revoke all on function public.normalize_party_phone(text) from public, anon;
grant execute on function public.normalize_party_phone(text) to authenticated;
grant execute on function public.current_profile() to authenticated;
grant execute on function public.is_active_user() to authenticated;
grant execute on function public.is_owner() to authenticated;
grant execute on function public.current_username() to authenticated;
revoke all on function public.idempotency_lookup(uuid,text,jsonb) from public, anon, authenticated;
revoke all on function public.idempotency_store(uuid,text,jsonb,jsonb,uuid) from public, anon, authenticated;
revoke all on function public.ensure_product_category() from public, anon, authenticated;
revoke all on function public.fill_item_product_name() from public, anon, authenticated;

-- ================================================================ RPCs
-- All stock/money math is server-side and atomic. Client-sent totals are
-- never trusted: subtotal/total/due are recomputed from the items here.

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

create or replace function public.archive_product(p_product_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.require_owner();
  update public.products set archived = true, updated_at = now()
  where id = p_product_id;
  if not found then raise exception 'Product not found'; end if;
end;
$$;

create or replace function public.adjust_stock(
  p_product_id uuid, p_delta numeric, p_reason text
) returns numeric
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_product public.products;
begin
  v_me := public.require_owner();
  if coalesce(p_delta, 0) = 0 then
    raise exception 'Enter adjustment qty more than 0';
  end if;
  select * into v_product from public.products
  where id = p_product_id for update;
  if not found then raise exception 'Product not found'; end if;
  if v_product.stock + p_delta < 0 then
    raise exception 'Stock cannot go below 0 (current stock %)', v_product.stock;
  end if;
  update public.products
  set stock = round(stock + p_delta, 2), updated_at = now()
  where id = p_product_id
  returning * into v_product;
  insert into public.stock_movements
    (product_id, date, type, qty, ref, note, balance_after, created_by)
  values (p_product_id, current_date, 'adjustment', p_delta,
          'Stock adjustment', coalesce(p_reason, ''), v_product.stock, v_me.id);
  return v_product.stock;
end;
$$;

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

-- ---------------------------------------------------------------- purchase
create or replace function public.create_purchase(
  p_supplier_name text, p_supplier_phone text, p_date date, p_bill_no text,
  p_items jsonb, p_discount numeric, p_paid numeric, p_payment_mode text,
  p_request_id uuid default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_supplier public.suppliers;
  v_phone text;
  v_item jsonb;
  v_product public.products;
  v_cost public.product_costs;
  v_qty numeric; v_rate numeric; v_amount numeric;
  v_subtotal numeric := 0;
  v_discount numeric := coalesce(p_discount, 0);
  v_paid numeric := coalesce(p_paid, 0);
  v_total numeric;
  v_purchase_id uuid;
  v_movement uuid;
  v_new_avg numeric;
  v_payload jsonb := jsonb_build_object(
    'supplierName', p_supplier_name, 'supplierPhone', p_supplier_phone,
    'date', p_date, 'billNo', p_bill_no, 'items', p_items,
    'discount', p_discount, 'paid', p_paid, 'paymentMode', p_payment_mode);
  v_existing jsonb;
begin
  v_me := public.require_active();
  v_existing := public.idempotency_lookup(p_request_id, 'create_purchase', v_payload);
  if v_existing is not null then return (v_existing->>'id')::uuid; end if;
  -- Supplier is identified by mobile number; name is optional.
  v_phone := public.normalize_party_phone(p_supplier_phone);
  if v_phone = '' then
    raise exception 'Enter the supplier mobile number (10 digits)';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one item';
  end if;
  if coalesce(p_payment_mode, 'Cash') not in ('Cash','UPI','Card','Bank Transfer','Credit') then
    raise exception 'Choose a valid payment mode';
  end if;

  -- Lock every product first (sorted, so concurrent bills cannot deadlock).
  perform 1 from public.products p
  where p.id in (select (e->>'productId')::uuid from jsonb_array_elements(p_items) e)
  order by p.id for update;
  if (select count(distinct (e->>'productId')) from jsonb_array_elements(p_items) e)
     <> (select count(*) from public.products p
         where p.id in (select (e->>'productId')::uuid from jsonb_array_elements(p_items) e)) then
    raise exception 'One of the selected products no longer exists';
  end if;

  -- Validate + compute subtotal server-side.
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item->>'qty')::numeric;
    v_rate := (v_item->>'rate')::numeric;
    select * into v_product from public.products where id = (v_item->>'productId')::uuid;
    if v_product.archived then
      raise exception '% is removed from the product list', v_product.name;
    end if;
    if coalesce(v_qty, 0) <= 0 then
      raise exception 'Qty must be more than 0 for %', v_product.name;
    end if;
    if coalesce(v_rate, -1) < 0 then
      raise exception 'Rate cannot be negative for %', v_product.name;
    end if;
    v_subtotal := v_subtotal + round(v_qty * v_rate, 2);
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

  select * into v_supplier from public.suppliers where phone = v_phone limit 1;
  if not found then
    insert into public.suppliers (name, phone, created_by)
    values (coalesce(nullif(trim(p_supplier_name), ''), v_phone), v_phone, v_me.id)
    returning * into v_supplier;
  elsif length(trim(coalesce(p_supplier_name, ''))) > 0
        and v_supplier.name = v_supplier.phone then
    update public.suppliers set name = trim(p_supplier_name)
    where id = v_supplier.id returning * into v_supplier;
  end if;

  insert into public.purchases
    (supplier_id, supplier_name, date, bill_no, subtotal, discount, total,
     paid, payment_mode, created_by, created_by_name)
  values
    (v_supplier.id, v_supplier.name, coalesce(p_date, current_date),
     coalesce(nullif(trim(p_bill_no), ''), '-'), v_subtotal, v_discount,
     v_total, v_paid, coalesce(p_payment_mode, 'Cash'), v_me.id, v_me.username)
  returning id into v_purchase_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item->>'qty')::numeric;
    v_rate := (v_item->>'rate')::numeric;
    v_amount := round(v_qty * v_rate, 2);
    select * into v_product from public.products where id = (v_item->>'productId')::uuid;

    insert into public.purchase_items (purchase_id, product_id, product_name, qty, rate, amount)
    values (v_purchase_id, v_product.id, v_product.name, v_qty, v_rate, v_amount);

    insert into public.product_costs (product_id) values (v_product.id)
    on conflict (product_id) do nothing;
    select * into v_cost from public.product_costs where product_id = v_product.id for update;
    -- Weighted average purchase price (same formula as the app).
    if v_product.stock <= 0 then
      v_new_avg := v_rate;
    else
      v_new_avg := round((v_product.stock * v_cost.avg_cost + v_qty * v_rate)
                         / (v_product.stock + v_qty), 2);
    end if;
    update public.product_costs set avg_cost = v_new_avg, updated_at = now()
    where product_id = v_product.id;
    update public.products
    set stock = round(stock + v_qty, 2), updated_at = now()
    where id = v_product.id
    returning * into v_product;

    insert into public.stock_movements
      (product_id, date, type, qty, ref, note, balance_after, created_by)
    values (v_product.id, coalesce(p_date, current_date), 'purchase', v_qty,
            'Purchase ' || coalesce(nullif(trim(p_bill_no), ''), '-'), '',
            v_product.stock, v_me.id)
    returning id into v_movement;
    insert into public.movement_rates (movement_id, rate) values (v_movement, v_rate);
  end loop;
  perform public.idempotency_store(
    p_request_id, 'create_purchase', v_payload,
    jsonb_build_object('id', v_purchase_id), v_me.id);
  return v_purchase_id;
end;
$$;

-- ---------------------------------------------------------------- sale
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

-- ---------------------------------------------------------------- voids (owner)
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

create or replace function public.void_purchase(p_purchase_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_purchase public.purchases;
  v_row record;
  v_product public.products;
  v_cost public.product_costs;
  v_qty_total numeric;
  v_value_total numeric;
begin
  v_me := public.require_owner();
  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if not found or v_purchase.status <> 'active' then
    raise exception 'Only an active purchase can be voided';
  end if;
  perform 1 from public.products p
  where p.id in (select product_id from public.purchase_items where purchase_id = p_purchase_id)
  order by p.id for update;

  -- Blocked when the bought stock is already sold (same rule as the app).
  for v_row in
    select pi.product_id, sum(pi.qty) as qty
    from public.purchase_items pi
    where pi.purchase_id = p_purchase_id and pi.product_id is not null
    group by pi.product_id
  loop
    select * into v_product from public.products where id = v_row.product_id;
    if v_product.stock < v_row.qty then
      raise exception 'Cannot void: only % % of % left, but this purchase added %. Some stock is already sold.',
        v_product.stock, v_product.unit, v_product.name, v_row.qty;
    end if;
  end loop;

  update public.purchases
  set status = 'void', voided_by = v_me.id, voided_at = now()
  where id = p_purchase_id;

  for v_row in
    select pi.product_id, sum(pi.qty) as qty, max(pi.rate) as rate
    from public.purchase_items pi
    where pi.purchase_id = p_purchase_id and pi.product_id is not null
    group by pi.product_id
  loop
    update public.products
    set stock = round(stock - v_row.qty, 2), updated_at = now()
    where id = v_row.product_id
    returning * into v_product;
    insert into public.stock_movements
      (product_id, date, type, qty, ref, note, balance_after, created_by)
    values (v_row.product_id, current_date, 'void-purchase', -v_row.qty,
            'Void purchase ' || v_purchase.bill_no, '', v_product.stock, v_me.id);

    -- Recompute average from opening + remaining active purchases.
    select * into v_cost from public.product_costs where product_id = v_row.product_id;
    if found then
      select v_cost.opening_stock + coalesce(sum(pi.qty), 0),
             v_cost.opening_stock * v_cost.opening_cost + coalesce(sum(pi.qty * pi.rate), 0)
      into v_qty_total, v_value_total
      from public.purchase_items pi
      join public.purchases pu on pu.id = pi.purchase_id
      where pi.product_id = v_row.product_id and pu.status = 'active';
      if v_qty_total > 0 then
        update public.product_costs
        set avg_cost = round(v_value_total / v_qty_total, 2), updated_at = now()
        where product_id = v_row.product_id;
      end if;
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------- payments
create or replace function public.record_payment(
  p_party_type text, p_party_id uuid, p_amount numeric, p_mode text,
  p_date date, p_note text, p_bill_id uuid default null,
  p_request_id uuid default null
) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_party_name text;
  v_remaining numeric := coalesce(p_amount, 0);
  v_total_due numeric := 0;
  v_alloc numeric;
  v_count int := 0;
  v_bill record;
  v_payload jsonb := jsonb_build_object(
    'partyType', p_party_type, 'partyId', p_party_id, 'amount', p_amount,
    'mode', p_mode, 'date', p_date, 'note', p_note, 'billId', p_bill_id);
  v_existing jsonb;
begin
  v_me := public.require_active();
  v_existing := public.idempotency_lookup(p_request_id, 'record_payment', v_payload);
  if v_existing is not null then return coalesce((v_existing->>'count')::int, 0); end if;
  if p_party_type not in ('supplier', 'customer') then
    raise exception 'Invalid party type';
  end if;
  if v_remaining <= 0 then
    raise exception 'Payment amount must be more than 0';
  end if;
  if coalesce(p_mode, 'Cash') not in ('Cash','UPI','Card','Bank Transfer') then
    raise exception 'Choose how the payment was received/paid (Cash, UPI, Card or Bank Transfer)';
  end if;

  if p_party_type = 'supplier' then
    select name into v_party_name from public.suppliers where id = p_party_id;
  else
    select name into v_party_name from public.customers where id = p_party_id;
  end if;
  if v_party_name is null then raise exception 'Party not found'; end if;

  -- Lock candidate bills oldest-first, compute dues, then allocate.
  if p_party_type = 'supplier' then
    perform 1 from public.purchases
    where supplier_id = p_party_id and status = 'active'
      and (p_bill_id is null or id = p_bill_id)
    order by date, created_at for update;
    select coalesce(sum(greatest(b.total - b.paid - coalesce(pay.paid_later, 0), 0)), 0)
    into v_total_due
    from public.purchases b
    left join (select bill_id, sum(amount) as paid_later
               from public.payments group by bill_id) pay on pay.bill_id = b.id
    where b.supplier_id = p_party_id and b.status = 'active'
      and (p_bill_id is null or b.id = p_bill_id);
  else
    perform 1 from public.sales
    where customer_id = p_party_id and status = 'active'
      and (p_bill_id is null or id = p_bill_id)
    order by date, created_at for update;
    select coalesce(sum(greatest(b.total - b.paid - coalesce(pay.paid_later, 0), 0)), 0)
    into v_total_due
    from public.sales b
    left join (select bill_id, sum(amount) as paid_later
               from public.payments group by bill_id) pay on pay.bill_id = b.id
    where b.customer_id = p_party_id and b.status = 'active'
      and (p_bill_id is null or b.id = p_bill_id);
  end if;

  if v_total_due <= 0 then
    if p_bill_id is not null then
      raise exception 'This bill has no due amount pending for this party';
    end if;
    raise exception 'No due amount pending for this party';
  end if;
  if v_remaining > v_total_due then
    raise exception 'Amount is more than total due (%)', v_total_due;
  end if;

  for v_bill in
    select b.id, b.bill_no,
           greatest(b.total - b.paid - coalesce(pay.paid_later, 0), 0) as due
    from (
      select id, bill_no, total, paid, date, created_at, supplier_id as party_id
      from public.purchases where p_party_type = 'supplier'
      union all
      select id, bill_no, total, paid, date, created_at, customer_id as party_id
      from public.sales where p_party_type = 'customer'
    ) b
    left join (select bill_id, sum(amount) as paid_later
               from public.payments group by bill_id) pay on pay.bill_id = b.id
    where b.party_id = p_party_id
      and (p_bill_id is null or b.id = p_bill_id)
      and greatest(b.total - b.paid - coalesce(pay.paid_later, 0), 0) > 0
      and exists (
        select 1 from public.purchases x where p_party_type = 'supplier'
          and x.id = b.id and x.status = 'active'
        union all
        select 1 from public.sales x where p_party_type = 'customer'
          and x.id = b.id and x.status = 'active'
      )
    order by b.date, b.created_at
  loop
    exit when v_remaining <= 0;
    v_alloc := round(least(v_bill.due, v_remaining), 2);
    if v_alloc <= 0 then continue; end if;
    insert into public.payments
      (party_type, party_id, party_name, bill_id, bill_no, date, amount,
       mode, note, created_by, created_by_name)
    values (p_party_type, p_party_id, v_party_name, v_bill.id, v_bill.bill_no,
            coalesce(p_date, current_date), v_alloc, coalesce(p_mode, 'Cash'),
            coalesce(p_note, ''), v_me.id, v_me.username);
    v_remaining := round(v_remaining - v_alloc, 2);
    v_count := v_count + 1;
  end loop;
  perform public.idempotency_store(
    p_request_id, 'record_payment', v_payload,
    jsonb_build_object('count', v_count), v_me.id);
  return v_count;
end;
$$;

-- ---------------------------------------------------------------- estimates RPCs
-- Estimates never touch stock, dues or profit. No cost fields exist here.
create or replace function public.create_estimate(
  p_customer_name text, p_customer_phone text, p_date date,
  p_validity_days int, p_items jsonb, p_discount numeric,
  p_request_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_phone text;
  v_customer public.customers;
  v_row record;
  v_product public.products;
  v_subtotal numeric := 0;
  v_discount numeric := coalesce(p_discount, 0);
  v_estimate_id uuid;
  v_no text;
  v_seq int;
  v_payload jsonb := jsonb_build_object(
    'customerName', p_customer_name, 'customerPhone', p_customer_phone,
    'date', p_date, 'validityDays', p_validity_days, 'items', p_items,
    'discount', p_discount);
  v_existing jsonb;
begin
  v_me := public.require_active();
  v_existing := public.idempotency_lookup(p_request_id, 'create_estimate', v_payload);
  if v_existing is not null then return v_existing; end if;
  if coalesce(p_validity_days, 0) < 1 then
    raise exception 'Estimate validity days must be more than 0';
  end if;
  v_phone := public.normalize_party_phone(p_customer_phone);
  if v_phone = '' then
    raise exception 'Enter the customer mobile number (10 digits)';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one item';
  end if;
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
  v_subtotal := round(v_subtotal, 2);
  if v_discount < 0 or v_discount > v_subtotal then
    raise exception 'Discount cannot be more than the subtotal (%)', v_subtotal;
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

  loop
    update public.shop_settings set next_estimate_seq = next_estimate_seq + 1
    where id = 1 returning next_estimate_seq - 1 into v_seq;
    v_no := 'EST-' || lpad(v_seq::text, 4, '0');
    exit when not exists (select 1 from public.estimates where estimate_no = v_no);
  end loop;

  insert into public.estimates
    (estimate_no, customer_id, customer_name, customer_phone, date,
     validity_days, subtotal, discount, total, created_by, created_by_name)
  values
    (v_no, v_customer.id, v_customer.name, v_phone,
     coalesce(p_date, current_date), greatest(coalesce(p_validity_days, 7), 1),
     v_subtotal, v_discount, round(v_subtotal - v_discount, 2),
     v_me.id, v_me.username)
  returning id into v_estimate_id;

  for v_row in
    select (e->>'productId')::uuid as product_id,
           (e->>'rate')::numeric as rate,
           sum((e->>'qty')::numeric) as qty
    from jsonb_array_elements(p_items) e group by 1, 2 order by 1
  loop
    select * into v_product from public.products where id = v_row.product_id;
    insert into public.estimate_items (estimate_id, product_id, product_name, qty, rate, amount)
    values (v_estimate_id, v_product.id, v_product.name, v_row.qty, v_row.rate,
            round(v_row.qty * v_row.rate, 2));
  end loop;
  perform public.idempotency_store(
    p_request_id, 'create_estimate', v_payload,
    jsonb_build_object('id', v_estimate_id, 'estimateNo', v_no), v_me.id);
  return jsonb_build_object('id', v_estimate_id, 'estimateNo', v_no);
end;
$$;

create or replace function public.update_estimate(
  p_estimate_id uuid, p_customer_name text, p_customer_phone text,
  p_date date, p_validity_days int, p_items jsonb, p_discount numeric
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_estimate public.estimates;
  v_phone text;
  v_customer public.customers;
  v_row record;
  v_product public.products;
  v_subtotal numeric := 0;
  v_discount numeric := coalesce(p_discount, 0);
begin
  v_me := public.require_active();
  select * into v_estimate from public.estimates
  where id = p_estimate_id for update;
  if not found then raise exception 'Estimate not found'; end if;
  if v_estimate.status <> 'open' then
    raise exception 'Only an open estimate can be edited';
  end if;
  if coalesce(p_validity_days, 0) < 1 then
    raise exception 'Estimate validity days must be more than 0';
  end if;
  v_phone := public.normalize_party_phone(p_customer_phone);
  if v_phone = '' then
    raise exception 'Enter the customer mobile number (10 digits)';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one item';
  end if;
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
  v_subtotal := round(v_subtotal, 2);
  if v_discount < 0 or v_discount > v_subtotal then
    raise exception 'Discount cannot be more than the subtotal (%)', v_subtotal;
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

  delete from public.estimate_items where estimate_id = p_estimate_id;
  for v_row in
    select (e->>'productId')::uuid as product_id,
           (e->>'rate')::numeric as rate,
           sum((e->>'qty')::numeric) as qty
    from jsonb_array_elements(p_items) e group by 1, 2 order by 1
  loop
    select * into v_product from public.products where id = v_row.product_id;
    insert into public.estimate_items (estimate_id, product_id, product_name, qty, rate, amount)
    values (p_estimate_id, v_product.id, v_product.name, v_row.qty, v_row.rate,
            round(v_row.qty * v_row.rate, 2));
  end loop;

  update public.estimates set
    customer_id = v_customer.id,
    customer_name = v_customer.name,
    customer_phone = v_phone,
    date = coalesce(p_date, date),
    validity_days = greatest(coalesce(p_validity_days, 7), 1),
    subtotal = v_subtotal, discount = v_discount,
    total = round(v_subtotal - v_discount, 2),
    edited_at = now(), updated_at = now()
  where id = p_estimate_id;
end;
$$;

create or replace function public.cancel_estimate(p_estimate_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.require_active();
  update public.estimates set status = 'cancelled', updated_at = now()
  where id = p_estimate_id and status = 'open';
  if not found then
    raise exception 'Only an open estimate can be cancelled';
  end if;
end;
$$;

-- Converted estimates are kept so the order link stays intact.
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

-- ---------------------------------------------------------------- edit/delete bills (owner)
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

create or replace function public.delete_purchase(p_purchase_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_purchase public.purchases;
  v_row record;
  v_product public.products;
  v_cost public.product_costs;
  v_qty_total numeric;
  v_value_total numeric;
begin
  v_me := public.require_owner();
  select * into v_purchase from public.purchases
  where id = p_purchase_id for update;
  if not found or v_purchase.status <> 'active' then
    raise exception 'Only an active purchase can be deleted';
  end if;
  perform 1 from public.products p
  where p.id in (select product_id from public.purchase_items
                 where purchase_id = p_purchase_id)
  order by p.id for update;
  for v_row in
    select product_id, sum(qty) as qty from public.purchase_items
    where purchase_id = p_purchase_id and product_id is not null
    group by product_id
  loop
    select * into v_product from public.products where id = v_row.product_id;
    if v_product.stock < v_row.qty then
      raise exception 'Cannot delete: only % % of % left, but this purchase added %. Some stock is already sold.',
        v_product.stock, v_product.unit, v_product.name, v_row.qty;
    end if;
  end loop;
  update public.purchases
  set status = 'deleted', deleted_at = now(), voided_by = v_me.id
  where id = p_purchase_id;
  for v_row in
    select product_id, sum(qty) as qty from public.purchase_items
    where purchase_id = p_purchase_id and product_id is not null
    group by product_id
  loop
    update public.products
    set stock = round(stock - v_row.qty, 2), updated_at = now()
    where id = v_row.product_id returning * into v_product;
    insert into public.stock_movements
      (product_id, date, type, qty, ref, note, balance_after, created_by)
    values (v_row.product_id, current_date, 'void-purchase', -v_row.qty,
            'Purchase deleted ' || v_purchase.bill_no, '', v_product.stock, v_me.id);
    select * into v_cost from public.product_costs where product_id = v_row.product_id;
    if found then
      select v_cost.opening_stock + coalesce(sum(pi.qty), 0),
             v_cost.opening_stock * v_cost.opening_cost
               + coalesce(sum(pi.qty * pi.rate), 0)
      into v_qty_total, v_value_total
      from public.purchase_items pi
      join public.purchases pu on pu.id = pi.purchase_id
      where pi.product_id = v_row.product_id and pu.status = 'active';
      if v_qty_total > 0 then
        update public.product_costs
        set avg_cost = round(v_value_total / v_qty_total, 2), updated_at = now()
        where product_id = v_row.product_id;
      end if;
    end if;
  end loop;
end;
$$;

create or replace function public.update_purchase(
  p_purchase_id uuid, p_supplier_name text, p_supplier_phone text,
  p_date date, p_bill_no text, p_items jsonb,
  p_discount numeric, p_paid numeric, p_payment_mode text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_purchase public.purchases;
  v_phone text;
  v_supplier public.suppliers;
  v_row record;
  v_product public.products;
  v_cost public.product_costs;
  v_subtotal numeric := 0;
  v_discount numeric := coalesce(p_discount, 0);
  v_paid numeric := coalesce(p_paid, 0);
  v_total numeric;
  v_later numeric;
  v_qty_total numeric;
  v_value_total numeric;
  v_final_stock numeric;
begin
  v_me := public.require_owner();
  select * into v_purchase from public.purchases
  where id = p_purchase_id for update;
  if not found or v_purchase.status <> 'active' then
    raise exception 'Only an active purchase can be edited';
  end if;
  v_phone := public.normalize_party_phone(p_supplier_phone);
  if v_phone = '' then
    raise exception 'Enter the supplier mobile number (10 digits)';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one item';
  end if;
  if coalesce(p_payment_mode, 'Cash') not in ('Cash','UPI','Card','Bank Transfer','Credit') then
    raise exception 'Choose a valid payment mode';
  end if;

  perform 1 from public.products p
  where p.id in (
    select product_id from public.purchase_items where purchase_id = p_purchase_id
    union
    select (e->>'productId')::uuid from jsonb_array_elements(p_items) e
  ) order by p.id for update;

  for v_row in
    select (e->>'productId')::uuid as product_id,
           (e->>'rate')::numeric as rate,
           (e->>'qty')::numeric as qty
    from jsonb_array_elements(p_items) e
  loop
    select * into v_product from public.products where id = v_row.product_id;
    if not found then raise exception 'One of the selected products no longer exists'; end if;
    if v_product.archived and not exists (
      select 1 from public.sale_items
      where sale_id = p_sale_id and product_id = v_row.product_id
    ) then
      raise exception '% is archived and cannot be sold', v_product.name;
    end if;
    if coalesce(v_row.qty, 0) <= 0 then
      raise exception 'Qty must be more than 0 for %', v_product.name;
    end if;
    if coalesce(v_row.rate, -1) < 0 then
      raise exception 'Rate cannot be negative for %', v_product.name;
    end if;
    v_subtotal := v_subtotal + round(v_row.qty * v_row.rate, 2);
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
  from public.payments where bill_id = p_purchase_id;
  if v_paid + v_later > v_total then
    raise exception 'Already paid % on this purchase. New total cannot be less than that.',
      round(v_paid + v_later, 2);
  end if;

  -- Final stock per affected product must not go below zero.
  for v_row in
    select coalesce(old.product_id, new.product_id) as product_id,
           coalesce(old.qty, 0) as old_qty, coalesce(new.qty, 0) as new_qty
    from (select product_id, sum(qty) as qty from public.purchase_items
          where purchase_id = p_purchase_id and product_id is not null
          group by product_id) old
    full join (select (e->>'productId')::uuid as product_id,
                      sum((e->>'qty')::numeric) as qty
               from jsonb_array_elements(p_items) e group by 1) new
      on new.product_id = old.product_id
  loop
    select * into v_product from public.products where id = v_row.product_id;
    v_final_stock := round(v_product.stock - v_row.old_qty + v_row.new_qty, 2);
    if v_final_stock < 0 then
      raise exception 'Cannot save: % stock would go below 0. Some purchased stock is already sold.',
        v_product.name;
    end if;
  end loop;

  select * into v_supplier from public.suppliers where phone = v_phone limit 1;
  if not found then
    insert into public.suppliers (name, phone, created_by)
    values (coalesce(nullif(trim(p_supplier_name), ''), v_phone), v_phone, v_me.id)
    returning * into v_supplier;
  elsif length(trim(coalesce(p_supplier_name, ''))) > 0
        and v_supplier.name = v_supplier.phone then
    update public.suppliers set name = trim(p_supplier_name)
    where id = v_supplier.id returning * into v_supplier;
  end if;

  create temp table if not exists tmp_affected_products
    (product_id uuid primary key) on commit drop;
  delete from tmp_affected_products;
  insert into tmp_affected_products
  select product_id from public.purchase_items
  where purchase_id = p_purchase_id and product_id is not null
  union
  select (e->>'productId')::uuid from jsonb_array_elements(p_items) e
  on conflict do nothing;

  -- Movement deltas before items are replaced.
  insert into public.stock_movements
    (product_id, date, type, qty, ref, note, balance_after, created_by)
  select d.product_id, current_date, 'adjustment', d.delta,
         'Purchase edited ' || v_purchase.bill_no, '',
         (select stock from public.products where id = d.product_id) + d.delta,
         v_me.id
  from (
    select coalesce(old.product_id, new.product_id) as product_id,
           round(coalesce(new.qty, 0) - coalesce(old.qty, 0), 2) as delta
    from (select product_id, sum(qty) as qty from public.purchase_items
          where purchase_id = p_purchase_id and product_id is not null
          group by product_id) old
    full join (select (e->>'productId')::uuid as product_id,
                      sum((e->>'qty')::numeric) as qty
               from jsonb_array_elements(p_items) e group by 1) new
      on new.product_id = old.product_id
  ) d
  where d.delta <> 0;

  update public.products p
  set stock = round(p.stock + d.delta, 2), updated_at = now()
  from (
    select coalesce(old.product_id, new.product_id) as product_id,
           round(coalesce(new.qty, 0) - coalesce(old.qty, 0), 2) as delta
    from (select product_id, sum(qty) as qty from public.purchase_items
          where purchase_id = p_purchase_id and product_id is not null
          group by product_id) old
    full join (select (e->>'productId')::uuid as product_id,
                      sum((e->>'qty')::numeric) as qty
               from jsonb_array_elements(p_items) e group by 1) new
      on new.product_id = old.product_id
  ) d
  where p.id = d.product_id;

  delete from public.purchase_items where purchase_id = p_purchase_id;
  for v_row in
    select (e->>'productId')::uuid as product_id,
           (e->>'rate')::numeric as rate,
           (e->>'qty')::numeric as qty
    from jsonb_array_elements(p_items) e
  loop
    select * into v_product from public.products where id = v_row.product_id;
    insert into public.purchase_items (purchase_id, product_id, product_name, qty, rate, amount)
    values (p_purchase_id, v_product.id, v_product.name, v_row.qty, v_row.rate,
            round(v_row.qty * v_row.rate, 2));
  end loop;

  update public.purchases set
    supplier_id = v_supplier.id,
    supplier_name = v_supplier.name,
    date = coalesce(p_date, date),
    bill_no = coalesce(nullif(trim(p_bill_no), ''), bill_no),
    subtotal = v_subtotal, discount = v_discount, total = v_total,
    paid = v_paid, payment_mode = coalesce(p_payment_mode, 'Cash'),
    edited_at = now()
  where id = p_purchase_id;

  -- Recompute average price for every affected product.
  for v_row in
    select product_id from tmp_affected_products
  loop
    select * into v_cost from public.product_costs where product_id = v_row.product_id;
    if found then
      select v_cost.opening_stock + coalesce(sum(pi.qty), 0),
             v_cost.opening_stock * v_cost.opening_cost
               + coalesce(sum(pi.qty * pi.rate), 0)
      into v_qty_total, v_value_total
      from public.purchase_items pi
      join public.purchases pu on pu.id = pi.purchase_id
      where pi.product_id = v_row.product_id and pu.status = 'active';
      if v_qty_total > 0 then
        update public.product_costs
        set avg_cost = round(v_value_total / v_qty_total, 2), updated_at = now()
        where product_id = v_row.product_id;
      end if;
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------- party/category/payment edit-delete (owner)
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

create or replace function public.rename_category(
  p_old_name text, p_new_name text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare v_new text := trim(coalesce(p_new_name, ''));
begin
  perform public.require_owner();
  if v_new = '' then raise exception 'Category name is required'; end if;
  if exists (select 1 from public.categories
             where lower(name) = lower(v_new)
               and lower(name) <> lower(p_old_name)) then
    raise exception 'A category with this name already exists';
  end if;
  update public.categories set name = v_new
  where lower(name) = lower(p_old_name);
  if not found then
    insert into public.categories (name) values (v_new) on conflict do nothing;
  end if;
  update public.products set category = v_new, updated_at = now()
  where lower(category) = lower(p_old_name);
end;
$$;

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


create or replace function public.create_expense(
  p_date date, p_category text, p_amount numeric,
  p_payment_mode text, p_note text, p_request_id uuid default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.profiles;
  v_id uuid;
  v_payload jsonb := jsonb_build_object(
    'date', p_date, 'category', p_category, 'amount', p_amount,
    'paymentMode', p_payment_mode, 'note', p_note);
  v_existing jsonb;
begin
  v_me := public.require_active();
  v_existing := public.idempotency_lookup(p_request_id, 'create_expense', v_payload);
  if v_existing is not null then return (v_existing->>'id')::uuid; end if;
  if length(trim(coalesce(p_category, ''))) = 0 then
    raise exception 'Expense category is required';
  end if;
  if coalesce(p_amount, 0) <= 0 then
    raise exception 'Expense amount must be more than 0';
  end if;
  if coalesce(p_payment_mode, 'Cash') not in ('Cash','UPI','Card','Bank Transfer') then
    raise exception 'Choose how the expense was paid (Cash, UPI, Card or Bank Transfer)';
  end if;
  insert into public.expenses
    (date, category, amount, payment_mode, note, created_by, created_by_name)
  values
    (coalesce(p_date, current_date), trim(p_category), round(p_amount, 2),
     coalesce(p_payment_mode, 'Cash'), coalesce(p_note, ''), v_me.id, v_me.username)
  returning id into v_id;
  perform public.idempotency_store(
    p_request_id, 'create_expense', v_payload,
    jsonb_build_object('id', v_id), v_me.id);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- CSV import
-- Owner-only catalogue import. Duplicate = same product code.
-- mode 'skip': existing codes skipped. mode 'update': details overwritten
-- and stock set to the sheet opening stock. Per-row errors are reported,
-- good rows still import (each row is its own savepoint).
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

-- ---------------------------------------------------------------- danger zone
-- Owner-only, typed confirmation required in the database itself.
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

-- Deterministic uuid for backup ids (demo ids are text like 'prod-...').
create or replace function public.backup_uuid(p_old_id text) returns uuid
language sql immutable set search_path = ''
as $$
  select (substr(md5(p_old_id), 1, 8) || '-' || substr(md5(p_old_id), 9, 4)
          || '-' || substr(md5(p_old_id), 13, 4) || '-' || substr(md5(p_old_id), 17, 4)
          || '-' || substr(md5(p_old_id), 21, 12))::uuid;
$$;

-- Restore a JSON backup exported by the app (demo or backend mode).
-- Logins/profiles are NOT touched. Owner-only + typed confirmation.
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

-- RPC execute: authenticated only (role checks happen inside each RPC).
revoke all on function public.create_product(text,text,text,text,text,numeric,numeric,numeric,numeric,uuid) from public, anon;
revoke all on function public.archive_product(uuid) from public, anon;
revoke all on function public.create_category(text) from public, anon;
revoke all on function public.import_products(jsonb,text) from public, anon;
revoke all on function public.adjust_stock(uuid,numeric,text) from public, anon;
revoke all on function public.update_opening_cost(uuid,numeric) from public, anon;
revoke all on function public.create_purchase(text,text,date,text,jsonb,numeric,numeric,text,uuid) from public, anon;
revoke all on function public.create_sale(text,text,date,jsonb,numeric,numeric,text,uuid,text,uuid) from public, anon;
revoke all on function public.void_sale(uuid) from public, anon;
revoke all on function public.void_purchase(uuid) from public, anon;
revoke all on function public.record_payment(text,uuid,numeric,text,date,text,uuid,uuid) from public, anon;
revoke all on function public.create_estimate(text,text,date,int,jsonb,numeric,uuid) from public, anon;
revoke all on function public.update_estimate(uuid,text,text,date,int,jsonb,numeric) from public, anon;
revoke all on function public.cancel_estimate(uuid) from public, anon;
revoke all on function public.delete_estimate(uuid) from public, anon;
revoke all on function public.delete_sale(uuid) from public, anon;
revoke all on function public.update_sale(uuid,text,text,date,jsonb,numeric,numeric,text) from public, anon;
revoke all on function public.delete_purchase(uuid) from public, anon;
revoke all on function public.update_purchase(uuid,text,text,date,text,jsonb,numeric,numeric,text) from public, anon;
revoke all on function public.update_party(text,uuid,text,text,text) from public, anon;
revoke all on function public.delete_party(text,uuid) from public, anon;
revoke all on function public.rename_category(text,text) from public, anon;
revoke all on function public.delete_category(text,text) from public, anon;
revoke all on function public.update_payment(uuid,numeric,date,text) from public, anon;
revoke all on function public.delete_payment(uuid) from public, anon;
revoke all on function public.clear_all_data(text) from public, anon;
revoke all on function public.import_backup(jsonb,text) from public, anon;
revoke all on function public.create_expense(date,text,numeric,text,text,uuid) from public, anon;
revoke all on function public.backup_uuid(text) from public, anon, authenticated;
grant execute on function public.create_product(text,text,text,text,text,numeric,numeric,numeric,numeric,uuid) to authenticated;
grant execute on function public.archive_product(uuid) to authenticated;
grant execute on function public.create_category(text) to authenticated;
grant execute on function public.import_products(jsonb,text) to authenticated;
grant execute on function public.adjust_stock(uuid,numeric,text) to authenticated;
grant execute on function public.update_opening_cost(uuid,numeric) to authenticated;
grant execute on function public.create_purchase(text,text,date,text,jsonb,numeric,numeric,text,uuid) to authenticated;
grant execute on function public.create_sale(text,text,date,jsonb,numeric,numeric,text,uuid,text,uuid) to authenticated;
grant execute on function public.void_sale(uuid) to authenticated;
grant execute on function public.void_purchase(uuid) to authenticated;
grant execute on function public.record_payment(text,uuid,numeric,text,date,text,uuid,uuid) to authenticated;
grant execute on function public.create_estimate(text,text,date,int,jsonb,numeric,uuid) to authenticated;
grant execute on function public.update_estimate(uuid,text,text,date,int,jsonb,numeric) to authenticated;
grant execute on function public.cancel_estimate(uuid) to authenticated;
grant execute on function public.delete_estimate(uuid) to authenticated;
grant execute on function public.delete_sale(uuid) to authenticated;
grant execute on function public.update_sale(uuid,text,text,date,jsonb,numeric,numeric,text) to authenticated;
grant execute on function public.delete_purchase(uuid) to authenticated;
grant execute on function public.update_purchase(uuid,text,text,date,text,jsonb,numeric,numeric,text) to authenticated;
grant execute on function public.update_party(text,uuid,text,text,text) to authenticated;
grant execute on function public.delete_party(text,uuid) to authenticated;
grant execute on function public.rename_category(text,text) to authenticated;
grant execute on function public.delete_category(text,text) to authenticated;
grant execute on function public.update_payment(uuid,numeric,date,text) to authenticated;
grant execute on function public.delete_payment(uuid) to authenticated;
grant execute on function public.clear_all_data(text) to authenticated;
grant execute on function public.import_backup(jsonb,text) to authenticated;
grant execute on function public.create_expense(date,text,numeric,text,text,uuid) to authenticated;

-- ================================================================ realtime
-- Owner phone sees employee bills without manual reload. RLS still applies
-- to realtime payloads, so employees never receive cost-table changes.
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array[
      'profiles','shop_settings','products','product_costs','suppliers',
      'customers','purchases','purchase_items','sales','sale_items',
      'sale_item_costs','expenses','payments','stock_movements','categories',
      'estimates','estimate_items','sales_returns','sales_return_items',
      'sales_return_item_costs'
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
