-- Taking off a diet choice ("No peanuts") left the rule it had put on the account's lists, because nothing
-- recorded who added an entry. `constraint_profiles.choice_rules` keeps that record:
--   {"rev": 8, "by": {"peanut": ["no_peanuts"]}}  the rule, and the diet choices that need it.
-- * Written only together with the lists, by the revision-checked route (lib/server/constraints.ts).
-- * It counts only while its `rev` is the row's own. A writer that does not know the column moves `rev`
--   without it, and from then on no rule counts as added by a choice: it stays until a person removes it.
-- * No backfill: nobody knows who added the entries that are there now, so null says "not known".
--
-- Safe to apply before the code, which is the order to use: a nullable column with no default, no data change,
-- and nothing reads it yet. Code without the column works too, and treats every rule as the person's own.
-- Down: supabase/migrations/down/20270220090000_diet_choice_rules.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.constraint_profiles add column if not exists choice_rules jsonb
  constraint constraint_profiles_choice_rules_shape check (choice_rules is null or jsonb_typeof(choice_rules) = 'object');
comment on column public.constraint_profiles.choice_rules is
  'Which diet choices put which rules on the lists; valid only while its rev equals the row''s rev.';
-- 20261125090200 restricted authenticated writes to named columns; the row is written with the account's own token.
grant insert (choice_rules), update (choice_rules) on table public.constraint_profiles to authenticated;
