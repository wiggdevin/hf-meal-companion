-- Every rule stays on its list. Only the record of which diet choice added it is lost, so the app asks again.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.constraint_profiles drop column if exists choice_rules;
