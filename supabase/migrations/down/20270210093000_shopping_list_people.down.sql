-- Reverse of 20270210093000_shopping_list_people.sql. Everybody is back to their own lists; no list, line or
-- tick is lost. The code works without the tables, so the order does not matter. The grants on the older tables stay,
-- because a hosted project had them before. Refuses while somebody
-- shares a list, unless `app.allow_down_data_loss = 'on'`: who shops with whom cannot be rebuilt.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $guard$
declare v_has boolean;
begin
  if to_regclass('public.shopping_list_people') is null then return; end if;
  -- Locked before the check, so no row can land between the check and the drop.
  lock table public.shopping_list_people in access exclusive mode;
  select exists (select 1 from public.shopping_list_people) into v_has;
  if v_has and coalesce(current_setting('app.allow_down_data_loss', true), '') <> 'on' then
    raise exception 'shopping_list_people holds rows that cannot be rebuilt; set app.allow_down_data_loss = on to drop it';
  end if;
end $guard$;

drop function if exists public.shopping_list_join(uuid, text, integer);
drop function if exists public.shopping_list_link(uuid, text, integer);
drop table if exists public.shopping_list_links;
drop table if exists public.shopping_list_people;
