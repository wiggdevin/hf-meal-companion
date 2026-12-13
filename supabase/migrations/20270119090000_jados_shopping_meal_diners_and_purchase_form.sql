-- JD-009 & JD-012 (JADOS 04a):
--   1. JD-009: optional per-meal diner overrides on `public.shopping_periods.meal_people` (jsonb),
--      validated with the same 1..30 whole-number bounds as `people`, persisted on shopping
--      accept/regeneration, and enforced by `public.recipe_accept_preview` when checking each
--      choice's `servingsConsumed` (absent falls back to `v_period.people`).
--   2. JD-012: omit plain tap water from shopping purchase lines in `public.recipe_accept_preview`,
--      convert cooked ingredients to their raw purchase form only when raw `purchase_grams` is
--      already known (`purchase_conversion_status <> 'unknown'`), pick a deterministic grouped
--      purchase name (`min(name collate "C")`), and carry any differing recipe ingredient name on
--      `shopping_lines.sources[].ingredientName` so Avoid and text rules match every source.
--
-- Apply BEFORE the JD-009/JD-012 app code goes live (the app reads/writes `meal_people` and
-- expects `recipe_accept_preview` to agree on per-meal diners, tap water omission, cooked names
-- and source ingredient names).
-- Five anchors in `recipe_accept_preview`, each exactly once; a re-run is a no-op (marker:
-- 'JD-012 source-names (JADOS 04a)'), and earlier local drafts (marker 'JD-009 (JADOS 04a)')
-- are detected and upgraded cleanly (or refused with a recovery instruction).
-- Down: supabase/migrations/down/20270119090000_jados_shopping_meal_diners_and_purchase_form.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create or replace function public.shopping_meal_people_valid(val jsonb) returns boolean
  language sql immutable parallel safe set search_path = '' as $fn$
    select case
      when val is null then true
      when jsonb_typeof(val) <> 'object' then false
      else (
        select coalesce(bool_and(
          e.key in ('breakfast', 'lunch', 'dinner', 'snack',
            'meal-1', 'meal-2', 'meal-3', 'meal-4', 'meal-5', 'meal-6')
          and jsonb_typeof(e.value) = 'number'
          and (e.value #>> '{}')::numeric > 0
          and (e.value #>> '{}')::numeric <= 30
          and (e.value #>> '{}')::numeric = trunc((e.value #>> '{}')::numeric)
        ), true)
        from jsonb_each(val) as e(key, value)
      )
    end
  $fn$;
comment on function public.shopping_meal_people_valid(jsonb) is
  'JADOS 04a (JD-009): validates shopping_periods.meal_people keys and whole-number diner counts 1..30. Pure.';
revoke all on function public.shopping_meal_people_valid(jsonb) from public, anon;
grant execute on function public.shopping_meal_people_valid(jsonb) to authenticated, service_role;

alter table public.shopping_periods add column if not exists meal_people jsonb;
do $constraint$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'shopping_periods_meal_people_check'
      and conrelid = 'public.shopping_periods'::regclass
  ) then
    alter table public.shopping_periods add constraint shopping_periods_meal_people_check
      check (public.shopping_meal_people_valid(meal_people)) not valid;
  end if;
end;
$constraint$;
alter table public.shopping_periods validate constraint shopping_periods_meal_people_check;
comment on column public.shopping_periods.meal_people is
  'JADOS 04a (JD-009): optional per-meal diner overrides (e.g. {"dinner": 4}); null means period people for every meal.';

create or replace function public._shopping_is_plain_tap_water(p_name text) returns boolean
  language sql immutable parallel safe set search_path = '' as $fn$
    select coalesce(
      btrim(regexp_replace(lower(coalesce(p_name, '')), '\s+', ' ', 'g'))
        ~ '^(?:(?:(?:tap|plain|municipal|filtered|cold|cool|chilled|ice|warm|lukewarm|tepid|hot|boiling|room[- ]temperature) )+water|water(?:(?:, | \()(?:tap|plain|municipal|filtered|cold|cool|chilled|ice|warm|lukewarm|tepid|hot|boiling|room[- ]temperature)\)?)*)$',
      false
    )
  $fn$;
comment on function public._shopping_is_plain_tap_water(text) is
  'JADOS 04a (JD-012): matches plain tap/cooking water only; mirrors lib/shopping/purchase-form.ts isPlainTapWater.';
revoke all on function public._shopping_is_plain_tap_water(text) from public, anon, authenticated;

create or replace function public._shopping_purchase_state(
  p_name text, p_state text, p_purchase_grams numeric, p_conversion text
) returns text language sql immutable parallel safe set search_path = '' as $fn$
    select case
      when p_state = 'cooked'
        and p_purchase_grams is not null
        and p_conversion is distinct from 'unknown'
        and not (lower(regexp_replace(coalesce(p_name, ''), '^\s+|\s+$', '', 'g')) ~ '^ready[- ]to[- ]eat(?:\s|$)')
      then 'raw'
      else p_state
    end
  $fn$;
comment on function public._shopping_purchase_state(text, text, numeric, text) is
  'JADOS 04a (JD-012): purchase state for a recipe ingredient; mirrors lib/shopping/purchase-form.ts purchaseStateFor.';
revoke all on function public._shopping_purchase_state(text, text, numeric, text) from public, anon, authenticated;

create or replace function public._shopping_purchase_name(
  p_name text, p_state text
) returns text language plpgsql immutable parallel safe set search_path = '' as $fn$
declare
  v_trimmed text := regexp_replace(coalesce(p_name, ''), '^\s+|\s+$', '', 'g');
  v_segments text[];
  v_kept text[];
  v_seg text;
  v_idx integer;
  v_base text;
  v_stripped text;
begin
  if p_state is distinct from 'cooked'
    or lower(v_trimmed) ~ '^ready[- ]to[- ]eat(?:\s|$)' then
    return v_trimmed;
  end if;
  v_segments := array(
    select regexp_replace(part, '^\s+|\s+$', '', 'g')
    from unnest(string_to_array(v_trimmed, ',')) with ordinality as t(part, ord)
    where regexp_replace(part, '^\s+|\s+$', '', 'g') <> ''
    order by ord
  );
  if coalesce(array_length(v_segments, 1), 0) > 0 then
    v_kept := array[v_segments[1]];
    for v_idx in 2 .. array_length(v_segments, 1) loop
      v_seg := v_segments[v_idx];
      if not (v_seg ~* '^(?:cooked|roasted|boiled|hard-boiled|soft-boiled|baked|broiled|grilled|steamed|poached|pan-fried|saut[eé]ed|braised|fried|scrambled|peeled & cooked|peeled & boiled)$') then
        v_kept := array_append(v_kept, v_seg);
      end if;
    end loop;
    v_base := array_to_string(v_kept, ', ');
  else
    v_base := v_trimmed;
  end if;
  v_stripped := regexp_replace(
    regexp_replace(
      v_base,
      '^(?:(?:cooked|roasted|boiled|hard-boiled|soft-boiled|baked|broiled|grilled|steamed|poached|pan-fried|saut[eé]ed|braised|fried|scrambled)\s+)+',
      '',
      'i'
    ),
    '^\s+|\s+$',
    '',
    'g'
  );
  if v_stripped <> '' then
    v_base := v_stripped;
  else
    v_base := v_trimmed;
  end if;
  return v_base;
end;
$fn$;
comment on function public._shopping_purchase_name(text, text) is
  'JADOS 04a (JD-012): purchase display name for a recipe ingredient; mirrors lib/shopping/purchase-form.ts purchaseLineName.';
revoke all on function public._shopping_purchase_name(text, text) from public, anon, authenticated;

do $migration$
declare
  definition text;
  draft_four_arg text := 'public._shopping_purchase_name(i.name,i.state,i.purchase_grams,i.purchase_conversion_status)';
  draft_v1_comment text := '-- raw purchase mass is already known, otherwise label honestly without inventing weights.';
  draft_grouped text := 'select identity,min(name) as name,bool_or(required) as required,';
  draft_sources text := '      select coalesce(jsonb_agg(jsonb_build_object(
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
      where not public._shopping_is_plain_tap_water(i.name)
        and jsonb_build_object(''foodRefId'',i.food_ref_id,''foodDbId'',i.food_db_id,
        ''catalogFoodRevisionId'',i.food_revision_id,
        ''purchaseState'',public._shopping_purchase_state(i.name,i.state,i.purchase_grams,i.purchase_conversion_status),
        ''variantKey'',public._shopping_purchase_state(i.name,i.state,i.purchase_grams,i.purchase_conversion_status))=v_line->''identity'';';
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
  if position('JD-012 source-names (JADOS 04a)' in definition) > 0 then
    return;
  end if;
  if position('JD-009 (JADOS 04a)' in definition) > 0 then
    -- C4: upgrade earlier local drafts (4-arg naming helper or pre-source-names draft) cleanly;
    -- refuse any unrecognized shape with a clear recovery instruction.
    if position(draft_four_arg in definition) > 0 then
      definition := replace(definition, draft_four_arg, 'public._shopping_purchase_name(i.name,i.state)');
      definition := replace(definition, draft_v1_comment,
        '-- raw purchase mass is already known, otherwise keep the line with no invented weight.');
    end if;
    if (length(definition) - length(replace(definition, draft_grouped, '')))
       / length(draft_grouped) <> 1
      or (length(definition) - length(replace(definition, draft_sources, '')))
       / length(draft_sources) <> 1 then
      raise exception 'jados_shopping_meal_diners_and_purchase_form: earlier local draft detected in recipe_accept_preview; run supabase/migrations/down/20270119090000_jados_shopping_meal_diners_and_purchase_form.down.sql then re-apply 20270119090000';
    end if;
    definition := replace(definition, draft_grouped,
      'select identity,min(name collate "C") as name,bool_or(required) as required,');
    definition := replace(definition, draft_sources, replacements[5]);
    execute definition;
    return;
  end if;
  for i in 1 .. array_length(anchors, 1) loop
    if (length(definition) - length(replace(definition, anchors[i], '')))
       / length(anchors[i]) <> 1 then
      raise exception 'jados_shopping_meal_diners_and_purchase_form (recipe_accept_preview): anchor % does not occur exactly once', i;
    end if;
    definition := replace(definition, anchors[i], replacements[i]);
  end loop;
  execute definition;
end;
$migration$;
drop function if exists public._shopping_purchase_name(text, text, numeric, text);
revoke all on function public.recipe_accept_preview(uuid,uuid,boolean) from public, anon;
grant execute on function public.recipe_accept_preview(uuid,uuid,boolean) to authenticated;
