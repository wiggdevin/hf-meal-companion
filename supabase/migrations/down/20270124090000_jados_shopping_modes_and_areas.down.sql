-- Reverse of 20270124090000_jados_shopping_modes_and_areas.sql.
-- Deploy code that no longer reads or writes price_mode, shopping_saved_areas, or
-- shopping_handoff_sessions BEFORE running this down script.

set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $migration$
declare
  definition text;
  anchors text[] := array[
    '      insert into public.shopping_periods(user_id,start_date,end_date,timezone,people,meal_people,
        meal_coverage,mode,effort,max_active_minutes,variety,budget_amount,currency,locale,lock_mode)
      values (v_user,(v_proof->''period''->>''startDate'')::date,
        (v_proof->''period''->>''endDate'')::date,v_proof->''period''->>''timezone'',
        (v_proof->''period''->>''people'')::numeric,
        case when jsonb_typeof(v_proof->''period''->''mealPeople'')=''object''
          and v_proof->''period''->''mealPeople'' <> ''{}''::jsonb
          then v_proof->''period''->''mealPeople'' else null end,
        array(select jsonb_array_elements_text(v_proof->''period''->''mealCoverage'')),
        v_proof->''period''->>''mode'',v_proof->''period''->>''effort'',
        (v_proof->''period''->>''maxActiveMinutes'')::integer,
        v_proof->''period''->>''variety'',(v_proof->''period''->>''budgetAmount'')::numeric,
        v_proof->''period''->>''currency'',v_proof->''period''->>''locale'',
        v_proof->''period''->>''lockMode'') returning * into v_period;',
    '      update public.shopping_periods set
        start_date=(v_proof->''period''->>''startDate'')::date,
        end_date=(v_proof->''period''->>''endDate'')::date,
        timezone=v_proof->''period''->>''timezone'',people=(v_proof->''period''->>''people'')::numeric,
        meal_people=case when jsonb_typeof(v_proof->''period''->''mealPeople'')=''object''
          and v_proof->''period''->''mealPeople'' <> ''{}''::jsonb
          then v_proof->''period''->''mealPeople'' else null end,
        meal_coverage=array(select jsonb_array_elements_text(v_proof->''period''->''mealCoverage'')),
        mode=v_proof->''period''->>''mode'',effort=v_proof->''period''->>''effort'',
        max_active_minutes=(v_proof->''period''->>''maxActiveMinutes'')::integer,
        variety=v_proof->''period''->>''variety'',budget_amount=(v_proof->''period''->>''budgetAmount'')::numeric,
        currency=v_proof->''period''->>''currency'',locale=v_proof->''period''->>''locale'',
        lock_mode=v_proof->''period''->>''lockMode'',rev=rev+1,plan_revision=plan_revision+1,
        updated_at=now() where id=v_period.id returning * into v_period;'];
  replacements text[] := array[
    '      -- JADOS 04a price_mode: persist chosen price strategy on period insert.
      insert into public.shopping_periods(user_id,start_date,end_date,timezone,people,meal_people,
        meal_coverage,mode,price_mode,effort,max_active_minutes,variety,budget_amount,currency,locale,lock_mode)
      values (v_user,(v_proof->''period''->>''startDate'')::date,
        (v_proof->''period''->>''endDate'')::date,v_proof->''period''->>''timezone'',
        (v_proof->''period''->>''people'')::numeric,
        case when jsonb_typeof(v_proof->''period''->''mealPeople'')=''object''
          and v_proof->''period''->''mealPeople'' <> ''{}''::jsonb
          then v_proof->''period''->''mealPeople'' else null end,
        array(select jsonb_array_elements_text(v_proof->''period''->''mealCoverage'')),
        v_proof->''period''->>''mode'',
        case when v_proof->''period''->>''priceMode'' in (''save_money'',''balanced'',''premium'')
          then v_proof->''period''->>''priceMode'' else ''balanced'' end,
        v_proof->''period''->>''effort'',
        (v_proof->''period''->>''maxActiveMinutes'')::integer,
        v_proof->''period''->>''variety'',(v_proof->''period''->>''budgetAmount'')::numeric,
        v_proof->''period''->>''currency'',v_proof->''period''->>''locale'',
        v_proof->''period''->>''lockMode'') returning * into v_period;',
    '      update public.shopping_periods set
        start_date=(v_proof->''period''->>''startDate'')::date,
        end_date=(v_proof->''period''->>''endDate'')::date,
        timezone=v_proof->''period''->>''timezone'',people=(v_proof->''period''->>''people'')::numeric,
        meal_people=case when jsonb_typeof(v_proof->''period''->''mealPeople'')=''object''
          and v_proof->''period''->''mealPeople'' <> ''{}''::jsonb
          then v_proof->''period''->''mealPeople'' else null end,
        meal_coverage=array(select jsonb_array_elements_text(v_proof->''period''->''mealCoverage'')),
        mode=v_proof->''period''->>''mode'',
        price_mode=case when v_proof->''period''->>''priceMode'' in (''save_money'',''balanced'',''premium'')
          then v_proof->''period''->>''priceMode'' else price_mode end,
        effort=v_proof->''period''->>''effort'',
        max_active_minutes=(v_proof->''period''->>''maxActiveMinutes'')::integer,
        variety=v_proof->''period''->>''variety'',budget_amount=(v_proof->''period''->>''budgetAmount'')::numeric,
        currency=v_proof->''period''->>''currency'',locale=v_proof->''period''->>''locale'',
        lock_mode=v_proof->''period''->>''lockMode'',rev=rev+1,plan_revision=plan_revision+1,
        updated_at=now() where id=v_period.id returning * into v_period;'];
  i integer;
begin
  select pg_get_functiondef('public.recipe_accept_preview(uuid,uuid,boolean)'::regprocedure)
    into definition;
  if position('JADOS 04a price_mode' in definition) = 0 then
    return;
  end if;
  for i in 1 .. array_length(replacements, 1) loop
    if (length(definition) - length(replace(definition, replacements[i], '')))
       / length(replacements[i]) <> 1 then
      raise exception 'jados_shopping_modes_and_areas down (recipe_accept_preview): replacement % does not occur exactly once', i;
    end if;
    definition := replace(definition, replacements[i], anchors[i]);
  end loop;
  execute definition;
end;
$migration$;
revoke all on function public.recipe_accept_preview(uuid,uuid,boolean) from public, anon;
grant execute on function public.recipe_accept_preview(uuid,uuid,boolean) to authenticated;

drop table if exists public.shopping_handoff_sessions;
drop table if exists public.shopping_saved_areas;
alter table public.shopping_periods drop column if exists price_mode;
