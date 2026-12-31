# JADOS recommendation scorecard — DRAFT (2026-12-12)

Status: **DRAFT. Every threshold is PROPOSED.** The lead, QA and the ranking owner freeze this at
Gate 01 (master plan §03 "Gate"). Nobody evaluates a weight change against it until a frozen copy
with a date exists in the audit register. No threshold, no promotion.

Written by test Lane C (branch `t3/jados-ranking-tests-replay`). Source plan:
`docs/plans/2026-12-12-jados-master-plan.md` §03.

## 1. What exists today

| Evidence | Where | Count |
|---|---|---|
| Regression corpus: restricted cohorts × both food worlds | `tests/meals/jados-restricted-cohorts.test.ts` | 9,312 judged plates, 0 hard-rule breaches (this spec only; swap, pinned, meal-count and replay plates are checked by their own specs and not added to this figure) |
| Replay set: ranked top three per slot | `scripts/ranking/jados-replay.ts`, golden `tests/fixtures/jados-ranking/replay-golden.json` | 8 cohorts × 2 worlds = 16 accounts, 5 dates × 4 slots = 320 slot-days, 960 ranked rows, 0 hard-rule breaches, 0 Avoid-family hits. Halal and kosher are not in the set: JC-001 leaves them empty |
| Claims, swaps, meal count 3→5, freshness | `tests/meals/jados-{claims,swaps,meal-count,freshness}.test.ts` | see the findings register (§6) |
| Real usage: `food_signal_events` (`picked`, `swapped_away`, `not_this`, `added`, with the offered slate and `ranking_version`) | migration `20261219090000_food_signal_events.sql` | **not counted.** Lane C had no production access by rule. QA reads the counts with a service-role read before the freeze |
| Real timings: `client_timings` | `pnpm timings` | **not counted**, same reason. Its allowed paths are capture, coach and `plan-chip:*` only: there is no Today slot-open path and no ranking step |
| One-tap reason codes | none | **no producer yet.** The plan asks for them; `food_signal_events` has no reason field |
| Price or cost data per plate | none in the ranking path | **no source.** Cost coverage cannot be measured until §04 ships labelled estimates |
| Blinded human comparisons | none | **none collected** |

All replay and corpus accounts are synthetic. No real account, person, or client data is used.

## 2. Cohort definitions

The same definitions are used in `tests/fixtures/jados-ranking/cohorts.ts`. Hard rules come from the
account's profile flags and allergens; the oracle in `tests/fixtures/jados-ranking/oracle.ts` checks
them by food name, independently of `lib/policy`.

| Cohort | Flags / allergens | Avoid marks |
|---|---|---|
| open-control | none | none |
| vegan | `vegan` | none |
| vegetarian | `vegetarian` | none |
| pescatarian | `pescatarian` | none |
| halal | `halal` | none |
| kosher | `kosher` (plus the `kosher_meat_dairy` plate rule in the open world) | none |
| peanut / tree-nut / shellfish / gluten | that allergen (gluten = `gluten`, `wheat`) | none |
| vegan-peanut-gluten, halal-shellfish-treenut, pescatarian-gluten-peanut, kosher-peanut, vegetarian-treenut-shellfish | combinations | none |
| avoid-chicken-rice | none | "Chicken breast", "Rice, white, cooked" |
| 60 random cohorts | seeded (mulberry32) mixes of the above | none |

Food worlds: **closed** (Favored/Eats foods judged by `suggestionItemsVerdict`) and **open**
(`admitUniverse` → v3 snapshot → `livePool`). Meal counts 3, 4 and 5.

A restricted cohort is any cohort except open-control. The halal and kosher cohorts currently get zero
plates (JC-001), so they are excluded from usefulness denominators until JC-001 is ruled on. They stay in
the breach count and in the shortage-rate count.

## 3. Metrics

Failures are in every denominator: a slot with no plate, a timeout, an error, or an offline shortage
counts as a miss. It is never dropped.

| # | Metric | Definition | Source | Denominator |
|---|---|---|---|---|
| M1 | Hard-rule breaches | Plates that break a diet, religious, allergy or Avoid rule | regression corpus + replay set (oracle) | every judged plate |
| M2 | Top-three usefulness | In a blinded pair (current top three vs proposed top three, same snapshot, order shuffled, ranker hidden), the share where the rater picks proposed or calls a tie | blinded comparison sheet (to build) | every compared slot, including empty ones |
| M3 | Repeat rejects | Share of `not_this` / `swapped_away` events whose `chosen_key` was rejected by the same account within the past 14 days | `food_signal_events` | all `not_this` + `swapped_away` events |
| M4 | Swaps | Share of offered slates that end in `swapped_away` | `food_signal_events` | all slates with an event |
| M5 | Time to a suitable meal | From opening Today on a slot to `picked` or a logged meal, p50 / p95 | **no source yet**: needs a new `client_timings` path for a Today slot (only `plan-chip:*` → `card-visible` exists) joined to `food_signal_events` | every opened slot, including ones never resolved (counted as a timeout at the cap) |
| M6 | Estimated cost coverage | Share of top-three plates with a labelled cost estimate | §04 price source (not yet available) | every ranked plate |
| M7 | Ranking latency | `rankPlates` / `planDay` time per day, p95 on the device | **no source yet**: `client_timings` has no ranking step | every planned day |
| M8 | Shortage rate | Share of slots with no plate | corpus + replay | every slot |
| M9 | Same-day repeat | Days where one plate appears in two slots | corpus (`jados-meal-count`) | every planned day |

## 4. PROPOSED thresholds (not frozen)

| # | PROPOSED threshold | Note |
|---|---|---|
| M1 | **0** in the corpus and the replay set, for every cohort | Plan §03: hard requirement, not up for tuning |
| M1b | No restricted cohort regresses on any metric below by more than its tolerance | Plan §03 "no regression in any restricted cohort" |
| M2 | Proposed wins or ties in ≥ 55 % of blinded pairs, lower 95 % bound > 50 %, ≥ 200 pairs across ≥ 6 cohorts | Lift and sample size are for QA to set |
| M3 | Not higher than current; target ≤ 10 % | Needs a baseline from real events first |
| M4 | Not higher than current + 2 points | Needs a baseline first |
| M5 | p50 ≤ 20 s, p95 ≤ 60 s; no worse than current | Needs a baseline first |
| M6 | Report only until §04 freezes its own coverage threshold | No source yet |
| M7 | p95 not more than 10 % above current on the reference phone | Device to be named at freeze |
| M8 | Not higher than current for any cohort; halal/kosher excluded until JC-001 is ruled on | |
| M9 | 0 same-day exact repeats at 3–5 meals once JC-004 is fixed; until then, report | |

Selection rules (PROPOSED): the replay set and the blinded set are drawn before evaluation from fixed
seeds; no cohort or date is removed after results are seen; ties count as "no lift".

## 5. How to replay

```sh
unset SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY NEXT_PUBLIC_SUPABASE_URL DATABASE_URL TYPESAFE_API_KEY OPENROUTER_API_KEY
mise exec node@22.18.0 -- pnpm exec tsx scripts/ranking/jados-replay.ts           # summary, two passes, compared with golden
mise exec node@22.18.0 -- pnpm exec tsx scripts/ranking/jados-replay.ts --write   # only on a deliberate ranking change
```

A proposed weight set goes in `PROPOSED` (`scripts/ranking/jados-replay-set.ts`). It multiplies the
app's own plate score per plate. Today it is the identity, so current vs proposed shows 0 diffs.

## 6. Findings register (Lane C, 2026-12-12)

| ID | Case | Severity | Expected | Actual | Test | Proposed fix | Owner gate |
|---|---|---|---|---|---|---|---|
| JC-001 | halal, kosher and their combinations, both worlds | S2 | Plain plant foods (rice, broccoli, lentils) admitted; plates on every day | 0 eligible foods, every slot a shortage. `preference-marks` needs a certificate for every food; `verifiedPreferenceFlags` has no producer | `jados-restricted-cohorts` `it.fails("JC-001 …")` | Clear whole plant foods (and non-meat whole foods with no alcohol) without a certificate, or ship a certification evidence producer | Policy owner + religious-rule review |
| JC-002 | Menu claim dish "Gluten-free pasta primavera", gluten account, no evidence | S3 (spec conflict) | Not among eligible picks (plan §03/§04) | Still one of the 3 picks, carrying the question "Ask about gluten, wheat" | `jados-claims` `it.fails("JC-002 …")` | Lead rules: either drop unverified claim dishes from picks, or accept "pick with a check" and update the plan | Lead ruling, then menu owner |
| JC-003 | Saved-meal swap, calories 500→700, protein target fixed at 45 g | S3 | Protein portion unchanged when calories move | Chicken 143.68 g → 201.15 g; protein 45 → 62 g (`savedAlternative` scales every ingredient by kcal) | `jados-swaps` `it.fails("JC-003 …")` | Hold protein-role grams in `savedAlternative`; scale carb and fat only (as `scaleComponents` does) | Meals/Today owner |
| JC-004 | Closed plant-based accounts at 4–5 meals | S3 | No identical plate twice in one day | Vegan: 2/30 days at 4 meals, 30/30 at 5. Vegetarian: 30/30 at 4 and 5. Pescatarian-gluten-peanut: 1/30 at 5 | `jados-meal-count` `it.fails("JC-004 …")` | Exclude or penalise an exact food set already placed that day in `planDay` — done 2026-12-31, 0 repeats | Ranking owner |
| JC-005 | Avoid on "Chicken breast" or "Rice, white", open world | S4 (by spec) | — | "Chicken thigh", "Wild rice", "Rice noodles" are still admitted: the family is the first comma segment | `jados-restricted-cohorts` (pinned, passing) | Product decision: keep, or offer "avoid all chicken" as a wider mark | Product owner |
| JC-006 | Kosher closed world | S4 (latent) | No meat with dairy on one plate | `planDay` has no `plateOk` for a closed world (a deleted probe: 60 of 120 plates mixed meat and dairy when meat was forced in; not reproducible from the commit). Unreachable today because JC-001 admits no meat | none (probe only) | Apply the `kosher_meat_dairy` plate rule in the closed world too | Ranking owner, with JC-001 |
| JC-007 | Open-world kosher acceptance test | S3 (test coverage) | The test exercises real admission | `tests/helpers/open-snapshot.ts` admits Favored foods without a verdict, so acceptance 8 passes on foods real admission would refuse | none | Build that test's snapshot through `admitUniverse` | Test owner |

JC-001 to JC-004 each have an `it.fails` test that turns red when the defect is fixed; JC-004 is fixed and its test is a normal one. JC-005 is a passing
pinned test, JC-006 a probe note, JC-007 a coverage note.

Safe false positives, noted only (fail-closed coverage costs, not breaches): "Shrimp-free fried rice" is
blocked for a shellfish account; oats stay unverified for vegan accounts; "Salmon fillet" and
"Salmon fillet, baked" are unverified for every account ("has not been confirmed as a food yet") while
"Salmon, baked" is allowed: the whole-food name match does not read "fillet".
