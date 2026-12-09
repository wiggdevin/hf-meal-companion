-- E2E-1 (real-browser audit 2026-12-08): an account food whose serving has no gram weight.
--
-- A food typed from the label as "1 each" (or a pouch, a can) has no known unit weight, so its
-- numbers cannot be stored per 100 g: `user_foods.per_100g` stayed '{}' and the row held nothing
-- else. The first log was right (its per-unit numbers ride on the log item, 20261211090000), but
-- the next sync pass rebuilt the food from the row as "1 g · 0 kcal" and a re-log added 0 kcal.
--
-- Two nullable columns keep what the user typed: `unit` (the food's own household unit) and
-- `per_unit` ({ "<nutrient code>": amount per one unit }, the same shape a log item's `per_unit`
-- has). The phone writes them only for a food with no unit weight; every other row leaves them
-- null and keeps `per_100g` as its one source. Nothing server-side reads them yet.
--
-- Production safety: two nullable columns with no default are a catalog-only change (no table
-- rewrite, no backfill); `if not exists` makes a re-run a no-op. The sync upsert
-- (`_sync_upsert`) names its columns, so an op never clears them.

alter table public.user_foods add column if not exists unit text;
alter table public.user_foods add column if not exists per_unit jsonb;

comment on column public.user_foods.unit is
  'The food''s own household unit (whole, pouch, can, ...) when its numbers are per unit (E2E-1).';
comment on column public.user_foods.per_unit is
  'Nutrients per ONE unit, {nutrient_code: amount}, for a food with no known unit weight (E2E-1).';
