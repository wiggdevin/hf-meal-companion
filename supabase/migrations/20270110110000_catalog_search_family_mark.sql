-- Audit 2026-12-08 L2-1: a family Avoid mark reaches every catalog food of that family in search.
--
-- catalog food_refs are shared, one per catalog food, and minted lazily by the first account that
-- opens the food. get_or_create_food_ref copies the family mark (food_membership_revisions) onto
-- a new ref only for the account that opens it, and set_food_membership marks only the refs that
-- exist when it runs (at most 50). catalog_search read pref_status per ref only, so when another
-- account minted "Apricots, dried" after this account marked "apricots" Avoid, this account's
-- search returned it allowed (or unverified), and coach compose read the same field.
--
-- The one change: a hit's mark combines its own user_food_prefs row with the caller's family
-- status from food_membership_revisions by food_name_norm(description), for both pref_status and
-- f_eats (so lib/search/features.ts parity holds). Avoid from either side wins (a family Avoid
-- excludes the whole family, docs/specs/phase-18-open-world-foods.md "Avoid list"); otherwise
-- Eats from either side. A Favor `eats` (favor_rev = rev) is not inherited, matching the backfill. The lookup is the table's primary
-- key (user_id, name_norm), under the owner-read RLS policy, as the caller (security invoker).
--
-- Everything else is the live body byte for byte: same signature, same 19 return columns, same
-- candidate clause, same pinned GUCs, same score expression. CREATE OR REPLACE keeps the comment;
-- the grants are restated anyway.
-- Down: supabase/migrations/down/20270110110000_catalog_search_family_mark.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

-- pg_trgm's GUCs must be registered in this backend before the per-function SET clauses
-- below; same line, same reason, as 20260912090100 and 20260921090000.
select similarity('prime', 'prime');

CREATE OR REPLACE FUNCTION public.catalog_search(p_q text, p_brand text DEFAULT NULL::text, p_prep text DEFAULT NULL::text, p_limit integer DEFAULT 25)
 RETURNS TABLE(catalog_food_id bigint, revision_id bigint, description text, brand text, source text, quality_class text, quality_flags text[], prep_state text, score numeric, pref_status text, category text, policy_categories text[], f_lexical numeric, f_trigram numeric, f_brand numeric, f_prep numeric, f_prior numeric, f_quality numeric, f_eats numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_temp'
 SET "pg_trgm.similarity_threshold" TO '0.25'
 SET "pg_trgm.word_similarity_threshold" TO '0.45'
AS $function$
  with q as (
    select
      websearch_to_tsquery('english', unaccent(public.catalog_expand_query(p_q))) as tsq,
      unaccent(lower(coalesce(p_q, '')))                           as raw,
      nullif(btrim(coalesce(p_brand, '')), '')                     as qbrand,
      nullif(nullif(btrim(coalesce(p_prep, '')), ''), 'unknown')   as qprep,
      auth.uid()                                                   as uid
  ),
  cand as (
    select
      r.catalog_food_id                                                        as catalog_food_id,
      r.id                                                                     as revision_id,
      r.description                                                            as description,
      r.brand                                                                  as brand,
      cf.source                                                                as source,
      r.quality_class                                                          as quality_class,
      r.quality_flags                                                          as quality_flags,
      r.prep_state                                                             as prep_state,
      mark.status                                                              as pref_status,
      r.category                                                               as category,
      r.policy_categories                                                      as policy_categories,
      round(ts_rank(r.search_doc, q.tsq, 32)::numeric, 6)           as f_lexical,
      round(similarity(r.description, q.raw)::numeric, 6)           as f_trigram,
      round(
        case
          when q.qbrand is null then 0
          when regexp_replace(lower(unaccent(btrim(coalesce(r.brand, '')))), '\s+', ' ', 'g')
             = regexp_replace(lower(unaccent(btrim(q.qbrand))), '\s+', ' ', 'g')  then 1
          when similarity(coalesce(r.brand, ''), q.qbrand) >= 0.6 then 0.6
          else 0
        end, 6)                                                                as f_brand,
      round(
        case
          when q.qprep is null or r.prep_state is null or r.prep_state = 'unknown' then 0.5
          when r.prep_state = q.qprep                  then 1
          else 0
        end, 6)                                                                as f_prep,
      round(least(1::numeric, ln(1 + coalesce(p.logs_90d, 0)) / ln(21::numeric)), 6) as f_prior,
      round(greatest(0::numeric,
            case r.quality_class
              when 'analytical' then 1.0 when 'survey' then 0.75
              when 'label'      then 0.5 else 0.25 end
          - case when 'energy_mismatch' = any(r.quality_flags) then 0.25 else 0 end), 6) as f_quality,
      round(
        case mark.status when 'eats' then 1 when 'avoid' then 0 else 0.5 end::numeric, 6) as f_eats
    from public.catalog_food_revisions r
    cross join q
    -- W059: barcode versions are never activated (see the header); the revision's own is_active
    -- below keeps one live row per barcode food.
    join public.catalog_versions v on v.id = r.catalog_version_id
                                  and (v.is_active or v.source in ('off', 'fdc_branded'))
    join public.catalog_foods    cf on cf.id = r.catalog_food_id
    left join public.food_refs   fr on fr.catalog_food_id = r.catalog_food_id
    left join public.user_food_prefs pref
           on pref.food_ref_id = fr.id and pref.user_id = q.uid
    -- 20270110110000 (audit 2026-12-08 L2-1): the caller's family mark (one row per normalized
    -- name, the key set_food_membership writes) counts beside the ref's own mark. A catalog ref
    -- minted by another account, a food with no ref yet, or a family past the 50-ref write cap
    -- is otherwise unmarked here, so an Avoid came back allowed. Avoid from either side wins: a
    -- family Avoid excludes every food of the family (docs/specs/phase-18-open-world-foods.md,
    -- "Avoid list"), so a stale ref Eats never overrides it. A Favor `eats` (favor_rev = rev) is
    -- not inherited, the same rule get_or_create_food_ref applies.
    left join public.food_membership_revisions fam
           on fam.user_id = q.uid
          and fam.name_norm = public.food_name_norm(r.description)
          and fam.status is not null
          and not (fam.status = 'eats' and fam.favor_rev is not distinct from fam.rev)
    cross join lateral (
      select case
               when pref.status = 'avoid' or fam.status = 'avoid' then 'avoid'
               when pref.status = 'eats'  or fam.status = 'eats'  then 'eats'
             end as status
    ) mark
    left join lateral (
      select count(*)::numeric as logs_90d
        from public.log_items li
        join public.log_entries le on le.id = li.entry_id
       where fr.id is not null
         and li.food_ref_id = fr.id
         and le.user_id = q.uid
         and le.deleted_at is null
         and le.local_date > current_date - 90
    ) p on true
    -- `%` and `<%` are the indexable forms of the two trigram gates (gin_trgm_ops supports the
    -- operators, not bare similarity()/word_similarity() comparisons); the pinned GUCs above hold
    -- their thresholds at 0.25 and 0.45, so this clause is exactly contracts §7's
    -- `similarity(description, raw) > 0.25 OR word_similarity(raw, description) > 0.45`.
    where r.is_active
      and (r.search_doc @@ q.tsq or r.description % q.raw or q.raw <% r.description)
  )
  select
    catalog_food_id, revision_id, description, brand, source, quality_class, quality_flags, prep_state,
    round(0.35 * f_lexical + 0.20 * f_trigram + 0.15 * f_brand + 0.10 * f_prep
        + 0.10 * f_prior  + 0.05 * f_quality + 0.05 * f_eats, 6) as score,
    pref_status, category, policy_categories,
    f_lexical, f_trigram, f_brand, f_prep, f_prior, f_quality, f_eats
  from cand
  order by score desc, revision_id asc
  limit least(greatest(coalesce(p_limit, 25), 1), 25);
$function$;

revoke execute on function public.catalog_search(text, text, text, integer) from public, anon;
grant  execute on function public.catalog_search(text, text, text, integer) to authenticated, service_role;
