-- Reverse of 20270115090000_jados_pantry_freshness.sql: restores the previous
-- `recipe_accept_preview` body byte for byte. No data changes in either direction.
set local lock_timeout = '3s';
do $migration$
declare
  definition text;
  anchors text[] := array[
    '      select coalesce(sum(confirmed_grams),0) into v_stock from public.shopping_pantry
        where user_id=v_user and deleted_at is null and identity=v_line->''identity'';',
    '          -- A checked purchase cannot hide a need that grew or became unknown (aggregateShopping).
          checked=case when need_grams is null or v_expected_line->>''needGrams'' is null
            or (v_expected_line->>''needGrams'')::numeric > need_grams
            then false else checked end,rev=rev+1,updated_at=now()',
    '          v_preserve := v_window.deleted_at is null and v_window_need is not null
            and v_window.need_grams is not null and v_window_need <= v_window.need_grams
            and (case when v_window_buy is null then v_window.buy_grams is null
              else v_window.buy_grams is null or v_window_buy <= v_window.buy_grams end);'];
  replacements text[] := array[
    '      -- JD-005 (JADOS 04): pantry stock older than 14 days in the period''s timezone is not
      -- subtracted silently; matches lib/shopping/aggregate.ts pantryAsOfDate / isPantryStockFresh.
      select coalesce(sum(confirmed_grams),0) into v_stock from public.shopping_pantry
        where user_id=v_user and deleted_at is null and identity=v_line->''identity''
          and (confirmed_at at time zone v_period.timezone)::date >= (
            case when v_period.end_date < (now() at time zone v_period.timezone)::date
              then v_period.start_date
              else (now() at time zone v_period.timezone)::date end
          ) - 14;',
    '          -- JD-006: a checked purchase cannot hide a need or buy quantity that grew or became
          -- unknown (aggregateShopping).
          checked=case when need_grams is null or v_expected_line->>''needGrams'' is null
            or (v_expected_line->>''needGrams'')::numeric > need_grams
            or greatest(0, (v_expected_line->>''needGrams'')::numeric
              - least((v_expected_line->>''needGrams'')::numeric, v_stock))
              > coalesce(buy_grams, greatest(0, need_grams - coalesce(confirmed_stock_grams, 0)))
            then false else checked end,rev=rev+1,updated_at=now()',
    '          -- JD-006: reopen a checked purchase window when its net buy quantity grows.
          v_preserve := v_window.deleted_at is null and v_window_need is not null
            and v_window.need_grams is not null and v_window_need <= v_window.need_grams
            and coalesce(v_window_buy, greatest(0, v_window_need - coalesce(v_window_stock, 0)))
              <= coalesce(v_window.buy_grams, greatest(0, v_window.need_grams - coalesce(v_window.confirmed_stock_grams, 0)));'];
  i integer;
begin
  select pg_get_functiondef('public.recipe_accept_preview(uuid,uuid,boolean)'::regprocedure)
    into definition;
  if position('JD-005 (JADOS 04)' in definition) = 0 then return; end if;
  for i in 1 .. array_length(replacements, 1) loop
    if (length(definition) - length(replace(definition, replacements[i], '')))
       / length(replacements[i]) <> 1 then
      raise exception 'jados_pantry_freshness down: replacement % does not occur exactly once', i;
    end if;
    definition := replace(definition, replacements[i], anchors[i]);
  end loop;
  execute definition;
end;
$migration$;
revoke all on function public.recipe_accept_preview(uuid,uuid,boolean) from public, anon;
grant execute on function public.recipe_accept_preview(uuid,uuid,boolean) to authenticated;
