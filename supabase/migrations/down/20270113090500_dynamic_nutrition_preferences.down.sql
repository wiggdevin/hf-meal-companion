-- Reverse of 20270113090500_dynamic_nutrition_preferences.sql. Deploy the code that no longer
-- reads or writes the preference first. Drops every account's opt-in (the overlay reads as off).
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop table if exists public.dynamic_nutrition_preferences;
