-- JD-005 (JADOS 04): pantry stock older than 14 days in the period's timezone is no longer
-- subtracted silently during shopping accept, matching `lib/shopping/aggregate.ts`
-- (`pantryAsOfDate` / `isPantryStockFresh`) and `lib/shopping/planner.ts`.
-- Anchors in `recipe_accept_preview`, each exactly once; a re-run is a no-op (marker:
-- 'JD-005 (JADOS 04)'). Function body only: no table lock beyond the catalog row, no data change.
-- Down: supabase/migrations/down/20270115090000_jados_pantry_freshness.down.sql.
set local lock_timeout = '3s';
do $migration$
declare
  definition text;
  anchors text[] := array[
    '      select coalesce(sum(confirmed_grams),0) into v_stock from public.shopping_pantry
        where user_id=v_user and deleted_at is null and identity=v_line->''identity'';'];
  replacements text[] := array[
    '      -- JD-005 (JADOS 04): pantry stock older than 14 days in the period''s timezone is not
      -- subtracted silently; matches lib/shopping/aggregate.ts pantryAsOfDate / isPantryStockFresh.
      select coalesce(sum(confirmed_grams),0) into v_stock from public.shopping_pantry
        where user_id=v_user and deleted_at is null and identity=v_line->''identity''
          and (confirmed_at at time zone v_period.timezone)::date >= (
            case when v_period.end_date < (now() at time zone v_period.timezone)::date
              then v_period.start_date
              else (now() at time zone v_period.timezone)::date end
          ) - 14;'];
  i integer;
begin
  select pg_get_functiondef('public.recipe_accept_preview(uuid,uuid,boolean)'::regprocedure)
    into definition;
  if position('JD-005 (JADOS 04)' in definition) > 0 then
    return;
  end if;
  for i in 1 .. array_length(anchors, 1) loop
    if (length(definition) - length(replace(definition, anchors[i], '')))
       / length(anchors[i]) <> 1 then
      raise exception 'jados_pantry_freshness (recipe_accept_preview): anchor % does not occur exactly once', i;
    end if;
    definition := replace(definition, anchors[i], replacements[i]);
  end loop;
  execute definition;
end;
$migration$;
revoke all on function public.recipe_accept_preview(uuid,uuid,boolean) from public, anon;
grant execute on function public.recipe_accept_preview(uuid,uuid,boolean) to authenticated;
