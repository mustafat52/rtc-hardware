-- Hardware Store System — Supabase (Postgres) schema for the production,
-- multi-device phase.
--
-- Current build: data is stored per-device in the browser (localStorage),
-- which is perfect for demo/presentation and single-device use.
-- Next phase: move reads/writes to these tables via Supabase Auth + RLS so
-- owner PC and employee phones share the same live data.
--
-- How to use later:
--   1. Create a Supabase project, open SQL Editor, run this file.
--   2. Enable Supabase Auth (email/password). Create owner + employee users.
--   3. Insert a row in `profiles` for each auth user with their role.
--   4. Point the app's data layer (src/store.ts) at Supabase instead of
--      localStorage. The business logic (weighted average, profit) stays
--      the same; ideally move stock/avg updates into Postgres functions
--      (RPC) so they are atomic across devices.

create extension if not exists pgcrypto;

-- ---------- users ----------
create table if not exists profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null,
  username text unique not null,
  role text not null check (role in ('owner', 'employee')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- settings ----------
create table if not exists shop_settings (
  id int primary key default 1 check (id = 1),
  shop_name text not null default 'Shree Hardware Store',
  phone text default '',
  address text default '',
  gstin text default '',
  invoice_prefix text not null default 'INV-',
  default_low_stock numeric not null default 10,
  next_bill_seq int not null default 1
);
insert into shop_settings (id) values (1) on conflict do nothing;

-- ---------- products / stock ----------
create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text default '',
  category text default 'General',
  brand text default '',
  unit text not null default 'pcs',
  selling_price numeric(12,2) not null default 0,
  opening_stock numeric(12,2) not null default 0,
  opening_cost numeric(12,2) not null default 0,
  stock numeric(12,2) not null default 0,
  avg_cost numeric(12,2) not null default 0, -- weighted average purchase price
  low_stock_qty numeric(12,2) not null default 10,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);

-- ---------- parties ----------
create table if not exists suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text default '',
  address text default '',
  created_at timestamptz not null default now()
);

create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text default '',
  address text default '',
  created_at timestamptz not null default now()
);

-- ---------- purchases ----------
create table if not exists purchases (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid references suppliers (id),
  supplier_name text not null,
  date date not null default current_date,
  bill_no text default '-',
  subtotal numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  paid numeric(12,2) not null default 0,
  payment_mode text not null default 'Cash',
  status text not null default 'active' check (status in ('active', 'void')),
  created_by text default '',
  created_at timestamptz not null default now()
);

create table if not exists purchase_items (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references purchases (id) on delete cascade,
  product_id uuid references products (id),
  product_name text not null,
  qty numeric(12,2) not null,
  rate numeric(12,2) not null,
  amount numeric(12,2) not null
);

-- ---------- sales ----------
create table if not exists sales (
  id uuid primary key default gen_random_uuid(),
  bill_no text not null,
  customer_id uuid references customers (id),
  customer_name text not null default 'Walk-in customer',
  customer_phone text default '',
  date date not null default current_date,
  subtotal numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  paid numeric(12,2) not null default 0,
  payment_mode text not null default 'Cash',
  status text not null default 'active' check (status in ('active', 'void')),
  created_by text default '',
  created_at timestamptz not null default now()
);

create table if not exists sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales (id) on delete cascade,
  product_id uuid references products (id),
  product_name text not null,
  qty numeric(12,2) not null,
  rate numeric(12,2) not null,
  amount numeric(12,2) not null,
  avg_cost numeric(12,2) not null default 0 -- cost snapshot for profit
);

-- ---------- expenses / payments / movements ----------
create table if not exists expenses (
  id uuid primary key default gen_random_uuid(),
  date date not null default current_date,
  category text not null,
  amount numeric(12,2) not null,
  payment_mode text not null default 'Cash',
  note text default '',
  created_by text default '',
  created_at timestamptz not null default now()
);

create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  party_type text not null check (party_type in ('supplier', 'customer')),
  party_id uuid not null,
  party_name text not null,
  bill_id uuid not null, -- purchases.id or sales.id
  bill_no text not null,
  date date not null default current_date,
  amount numeric(12,2) not null,
  mode text not null default 'Cash',
  note text default '',
  created_at timestamptz not null default now()
);

create table if not exists stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products (id),
  date date not null default current_date,
  type text not null check (type in ('opening','purchase','sale','adjustment','void-purchase','void-sale')),
  qty numeric(12,2) not null, -- signed
  rate numeric(12,2),
  ref text default '',
  note text default '',
  balance_after numeric(12,2) not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_purchases_date on purchases (date);
create index if not exists idx_sales_date on sales (date);
create index if not exists idx_expenses_date on expenses (date);
create index if not exists idx_purchase_items_product on purchase_items (product_id);
create index if not exists idx_sale_items_product on sale_items (product_id);
create index if not exists idx_movements_product on stock_movements (product_id);
create index if not exists idx_payments_bill on payments (bill_id);

-- ---------- row level security ----------
-- Simple model for one shop: any signed-in active user can read/write shop
-- data; only owners can manage profiles/settings and void bills.
-- IMPORTANT: cost/profit hiding for employees must ALSO be enforced here in
-- production (e.g. expose a products view without avg_cost to employees),
-- because UI hiding alone is not security once data is on a server.

alter table profiles enable row level security;
alter table shop_settings enable row level security;
alter table products enable row level security;
alter table suppliers enable row level security;
alter table customers enable row level security;
alter table purchases enable row level security;
alter table purchase_items enable row level security;
alter table sales enable row level security;
alter table sale_items enable row level security;
alter table expenses enable row level security;
alter table payments enable row level security;
alter table stock_movements enable row level security;

create or replace function is_owner() returns boolean
language sql stable security definer as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role = 'owner' and active
  );
$$;

create or replace function is_active_user() returns boolean
language sql stable security definer as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and active
  );
$$;

-- profiles: users see themselves; owner manages all
create policy profiles_select on profiles for select using (id = auth.uid() or is_owner());
create policy profiles_write on profiles for all using (is_owner()) with check (is_owner());

-- settings: everyone reads (shop name on bills), owner writes
create policy settings_select on shop_settings for select using (is_active_user());
create policy settings_write on shop_settings for all using (is_owner()) with check (is_owner());

-- shop data: active users read/write (tighten deletes/voids to owner in app + policies as needed)
do $$
declare t text;
begin
  foreach t in array array[
    'products','suppliers','customers','purchases','purchase_items',
    'sales','sale_items','expenses','payments','stock_movements'
  ]
  loop
    execute format('create policy %I_all on %I for all using (is_active_user()) with check (is_active_user())', t, t);
  end loop;
end $$;
