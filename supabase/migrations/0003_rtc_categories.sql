-- =====================================================================
-- RTC Hardware — replace product categories with RTC's exact 14
-- =====================================================================
-- WHEN TO RUN: only if 0001_secure_backend.sql was ALREADY run before
-- 1 Jan 2027 (older category seed). Fresh projects run the current
-- 0001 only — it already contains these categories — and skip this.
-- Safe to re-run.
--
-- Result: categories table holds exactly these 14, in this order:
--   Asian paints, Birla opus, F cpvc, F upvc, K cpvc, K upvc, KING,
--   ASTRAL, PIDILITE, LOCK, DEEP PAINTS, AQ, BIRLA, BRUSH
-- Categories added later inside the app (sort_order 999+) are kept
-- after the 14 — only the old seeded categories are removed.
--
-- Existing products in old categories are remapped:
--   Paint -> Asian paints     Plumbing -> ASTRAL
--   Cement & Sand -> BIRLA    Steel -> KING      Tools -> KING
--   Fittings -> LOCK          Wood -> BIRLA      Tiles -> BIRLA
--   Electrical -> AQ          General -> AQ
--   Categories the owner added in-app are kept after the 14.
-- =====================================================================

alter table public.categories
  add column if not exists sort_order int not null default 999;

-- 1. Insert / fix the 14 (exact spelling + order).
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

-- 2. Remap products out of old categories (exact-case fixes included).
update public.products p set category = m.new_category, updated_at = now()
from (values
  ('paint', 'Asian paints'),
  ('plumbing', 'ASTRAL'),
  ('cement & sand', 'BIRLA'),
  ('steel', 'KING'),
  ('tools', 'KING'),
  ('fittings', 'LOCK'),
  ('wood', 'BIRLA'),
  ('tiles', 'BIRLA'),
  ('electrical', 'AQ'),
  ('general', 'AQ'),
  ('', 'AQ')
) as m(old_category, new_category)
where lower(trim(coalesce(p.category, ''))) = m.old_category;

-- Exact RTC spelling on products too (e.g. 'asian paints' -> 'Asian paints').
update public.products p set category = v.name, updated_at = now()
from (values
  ('Asian paints'), ('Birla opus'), ('F cpvc'), ('F upvc'), ('K cpvc'),
  ('K upvc'), ('KING'), ('ASTRAL'), ('PIDILITE'), ('LOCK'),
  ('DEEP PAINTS'), ('AQ'), ('BIRLA'), ('BRUSH')
) as v(name)
where lower(trim(p.category)) = lower(v.name) and p.category <> v.name;

-- Products in any other category the owner added in-app are left
-- untouched; only the old seeded categories above were remapped.

-- 3. Delete the old seeded categories by name.
delete from public.categories c
where lower(c.name) in (
  'general', 'cement & sand', 'steel', 'paint', 'plumbing',
  'tools', 'fittings', 'wood', 'electrical', 'tiles'
);

-- Verify: the 14 in order, with product counts.
select
  c.sort_order,
  c.name as category,
  count(p.id) as products
from public.categories c
left join public.products p
  on lower(trim(p.category)) = lower(c.name) and p.archived = false
group by c.sort_order, c.name
order by c.sort_order, c.name;
