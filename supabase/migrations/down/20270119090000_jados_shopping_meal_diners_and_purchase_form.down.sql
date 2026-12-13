-- Reverse of 20270119090000_jados_shopping_meal_diners_and_purchase_form.sql: restores the
-- previous `recipe_accept_preview` body byte for byte, drops the helper functions, and drops
-- `shopping_periods.meal_people` (refusing while any list stores per-meal diners unless
-- `app.allow_down_data_loss = 'on'`).
set local lock_timeout = '3s';
set local statement_timeout = '30s';

-- C3: lock the table BEFORE checking for per-meal diners so no save can land between the check
-- and the column drop, and query the column dynamically only when it exists so a second down
-- run succeeds cleanly.
lock table public.shopping_periods in access exclusive mode;

do $guard$
declare
  has_meal_people boolean := false;
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'shopping_periods'
      and column_name = 'meal_people'
  ) then
    execute 'select exists (select 1 from public.shopping_periods where meal_people is not null)'
      into has_meal_people;
    if has_meal_people
      and coalesce(current_setting('app.allow_down_data_loss', true), '') <> 'on' then
      raise exception 'lists have per-meal diners; set app.allow_down_data_loss = on to drop shopping_periods.meal_people';
    end if;
  end if;
end;
$guard$;

do $migration$
declare
  definition text;
  anchors text[] := array[
    '      insert into public.shopping_periods(user_id,start_date,end_date,timezone,people,
        meal_coverage,mode,effort,max_active_minutes,variety,budget_amount,currency,locale,lock_mode)
      values (v_user,(v_proof->''period''->>''startDate'')::date,
        (v_proof->''period''->>''endDate'')::date,v_proof->''period''->>''timezone'',
        (v_proof->''period''->>''people'')::numeric,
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
        meal_coverage=array(select jsonb_array_elements_text(v_proof->''period''->''mealCoverage'')),
        mode=v_proof->''period''->>''mode'',effort=v_proof->''period''->>''effort'',
        max_active_minutes=(v_proof->''period''->>''maxActiveMinutes'')::integer,
        variety=v_proof->''period''->>''variety'',budget_amount=(v_proof->''period''->>''budgetAmount'')::numeric,
        currency=v_proof->''period''->>''currency'',locale=v_proof->''period''->>''locale'',
        lock_mode=v_proof->''period''->>''lockMode'',rev=rev+1,plan_revision=plan_revision+1,
        updated_at=now() where id=v_period.id returning * into v_period;',
    '    if exists (
      with u as (select value as row from jsonb_array_elements(v_proof->''choices''))
      select 1 from u where (row->>''servingsConsumed'')::numeric
        is distinct from round(v_period.people * (row->>''servingFraction'')::numeric,4)
        or row->>''batchId'' is null
    ) then raise exception ''invalid recipe allocation'' using errcode = ''22023''; end if;',
    '    ), needs as (
      select jsonb_build_object(''foodRefId'',i.food_ref_id,''foodDbId'',i.food_db_id,
        ''catalogFoodRevisionId'',i.food_revision_id,''purchaseState'',i.state,
        ''variantKey'',i.state) as identity,
        i.name, i.required,
        case when i.purchase_conversion_status=''unknown'' then null
          else round(i.purchase_grams*(u.row->>''servingsConsumed'')::numeric/r.servings,4) end as grams,
        i.purchase_conversion_status as conversion
      from uses u join public.recipe_catalog_revisions r
        on r.id=(u.row->>''recipeRevisionId'')::uuid
      join public.recipe_catalog_items i on i.recipe_revision_id=r.id
    ), grouped as (
      select identity,min(name) as name,bool_or(required) as required,',
    '      select coalesce(jsonb_agg(jsonb_build_object(
        ''localDate'',u.row->>''localDate'',''slotId'',u.row->>''slotId'',
        ''recipeId'',u.row->>''recipeId'',''recipeRevisionId'',u.row->>''recipeRevisionId'',
        ''ingredientSeq'',i.seq,''batchId'',u.row->>''batchId'',
        ''requiredGrams'',case when i.purchase_conversion_status=''unknown'' then null
          else round(i.purchase_grams*(u.row->>''servingsConsumed'')::numeric/r.servings,4) end)
        order by u.row->>''localDate'',u.row->>''slotId'',i.seq),''[]''::jsonb)
        into v_sources
      from uses u join public.recipe_catalog_revisions r
        on r.id=(u.row->>''recipeRevisionId'')::uuid
      join public.recipe_catalog_items i on i.recipe_revision_id=r.id
      where jsonb_build_object(''foodRefId'',i.food_ref_id,''foodDbId'',i.food_db_id,
        ''catalogFoodRevisionId'',i.food_revision_id,''purchaseState'',i.state,
        ''variantKey'',i.state)=v_line->''identity'';'];
  replacements text[] := array[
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
        updated_at=now() where id=v_period.id returning * into v_period;',
    '    -- JD-009 (JADOS 04a): allow optional per-meal diners on v_period.meal_people; absent falls
    -- back to v_period.people so older proofs and lists behave identically.
    if exists (
      with u as (select value as row from jsonb_array_elements(v_proof->''choices''))
      select 1 from u where (row->>''servingsConsumed'')::numeric
        is distinct from round(coalesce(
          case when v_period.meal_people is not null and v_period.meal_people ? (row->>''slotId'')
            then (v_period.meal_people->>(row->>''slotId''))::numeric end,
          case when v_period.meal_people is not null and row ? ''dinerKey''
            and v_period.meal_people ? (row->>''dinerKey'')
            then (v_period.meal_people->>(row->>''dinerKey''))::numeric end,
          v_period.people
        ) * (row->>''servingFraction'')::numeric,4)
        or row->>''batchId'' is null
    ) then raise exception ''invalid recipe allocation'' using errcode = ''22023''; end if;',
    '    ), needs as (
      -- JD-012 (JADOS 04a): omit plain tap water; convert cooked foods to raw form only when
      -- raw purchase mass is already known, otherwise keep the line with no invented weight.
      select jsonb_build_object(''foodRefId'',i.food_ref_id,''foodDbId'',i.food_db_id,
        ''catalogFoodRevisionId'',i.food_revision_id,
        ''purchaseState'',public._shopping_purchase_state(i.name,i.state,i.purchase_grams,i.purchase_conversion_status),
        ''variantKey'',public._shopping_purchase_state(i.name,i.state,i.purchase_grams,i.purchase_conversion_status)) as identity,
        public._shopping_purchase_name(i.name,i.state) as name,
        i.required,
        case when i.purchase_grams is null or i.purchase_conversion_status=''unknown'' then null
          else round(i.purchase_grams*(u.row->>''servingsConsumed'')::numeric/r.servings,4) end as grams,
        i.purchase_conversion_status as conversion
      from uses u join public.recipe_catalog_revisions r
        on r.id=(u.row->>''recipeRevisionId'')::uuid
      join public.recipe_catalog_items i on i.recipe_revision_id=r.id
      where not public._shopping_is_plain_tap_water(i.name)
    ), grouped as (
      select identity,min(name collate "C") as name,bool_or(required) as required,',
    '      -- JD-012 source-names (JADOS 04a): carry each differing recipe ingredient name on its
      -- source so Avoid and text rules still match after purchase-name normalization or grouping.
      select coalesce(jsonb_agg(jsonb_build_object(
        ''localDate'',u.row->>''localDate'',''slotId'',u.row->>''slotId'',
        ''recipeId'',u.row->>''recipeId'',''recipeRevisionId'',u.row->>''recipeRevisionId'',
        ''ingredientSeq'',i.seq,''batchId'',u.row->>''batchId'',
        ''requiredGrams'',case when i.purchase_grams is null or i.purchase_conversion_status=''unknown'' then null
          else round(i.purchase_grams*(u.row->>''servingsConsumed'')::numeric/r.servings,4) end)
        || case when regexp_replace(coalesce(i.name,''''),''^\s+|\s+$'','''',''g'') <> ''''
            and regexp_replace(coalesce(i.name,''''),''^\s+|\s+$'','''',''g'') is distinct from v_expected_line->>''name''
          then jsonb_build_object(''ingredientName'',regexp_replace(i.name,''^\s+|\s+$'','''',''g''))
          else ''{}''::jsonb end
        order by u.row->>''localDate'',u.row->>''slotId'',i.seq),''[]''::jsonb)
        into v_sources
      from uses u join public.recipe_catalog_revisions r
        on r.id=(u.row->>''recipeRevisionId'')::uuid
      join public.recipe_catalog_items i on i.recipe_revision_id=r.id
      where not public._shopping_is_plain_tap_water(i.name)
        and jsonb_build_object(''foodRefId'',i.food_ref_id,''foodDbId'',i.food_db_id,
        ''catalogFoodRevisionId'',i.food_revision_id,
        ''purchaseState'',public._shopping_purchase_state(i.name,i.state,i.purchase_grams,i.purchase_conversion_status),
        ''variantKey'',public._shopping_purchase_state(i.name,i.state,i.purchase_grams,i.purchase_conversion_status))=v_line->''identity'';'];
  i integer;
begin
  select pg_get_functiondef('public.recipe_accept_preview(uuid,uuid,boolean)'::regprocedure)
    into definition;
  if position('JD-009 (JADOS 04a)' in definition) = 0 then return; end if;
  for i in 1 .. array_length(replacements, 1) loop
    if (length(definition) - length(replace(definition, replacements[i], '')))
       / length(replacements[i]) <> 1 then
      raise exception 'jados_shopping_meal_diners_and_purchase_form down: replacement % does not occur exactly once', i;
    end if;
    definition := replace(definition, replacements[i], anchors[i]);
  end loop;
  execute definition;
end;
$migration$;
revoke all on function public.recipe_accept_preview(uuid,uuid,boolean) from public, anon;
grant execute on function public.recipe_accept_preview(uuid,uuid,boolean) to authenticated;

drop function if exists public._shopping_purchase_name(text, text);
drop function if exists public._shopping_purchase_name(text, text, numeric, text);
drop function if exists public._shopping_purchase_state(text, text, numeric, text);
drop function if exists public._shopping_is_plain_tap_water(text);

alter table public.shopping_periods drop constraint if exists shopping_periods_meal_people_check;
alter table public.shopping_periods drop column if exists meal_people;
drop function if exists public.shopping_meal_people_valid(jsonb);
