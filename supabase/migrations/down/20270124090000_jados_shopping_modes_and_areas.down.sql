-- Reverse of 20270124090000_jados_shopping_modes_and_areas.sql.
-- Deploy code that no longer reads or writes price_mode, shopping_saved_areas, or
-- shopping_handoff_sessions BEFORE running this down script.

set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop table if exists public.shopping_handoff_sessions;
drop table if exists public.shopping_saved_areas;
alter table public.shopping_periods drop column if exists price_mode;
