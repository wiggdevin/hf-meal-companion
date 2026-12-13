# JADOS audit register · Gate 01

Cross-lane defect register and gate scorecard for [the master plan](../../plans/2026-12-12-jados-master-plan.md), section 01. The lead owns this file. Lanes own their own folders and report findings here through the lead.

- Base: `feat/meal-companion-upgrade` at `90136a9` (handoff commit).
- Backend: one local Supabase stack (`project_id = meal-companion`, API `127.0.0.1:54321`, Mailpit `127.0.0.1:54324`). Synthetic accounts only. No production reads or writes.
- Result words: PASS, FAIL, GAP (capability missing), BLOCKED (cannot run here), UNTESTED.

## Lanes, wave 1 (started 2026-12-12)

| Lane | Model | Scope | Evidence folder | Status | Commit |
| --- | --- | --- | --- | --- | --- |
| A | Claude Opus 5.5, high | Paired human/agent replay A1, A2, A6 | `docs/audit/jados-replay/`, `scripts/readiness/`, `tests/readiness/` | running | — |
| B | Gemini 4 Neon (ran `gemini-4-neon-high`) | Route/state matrix, UI accessibility | `docs/audit/jados-ui/`, `tests/ui/jados-*` | merged; lead reran 15 pass + 9 `it.fails`, each fails on its intended assertion | `bf93fae` |
| C | Claude Opus 5.5, high | Ranking and admission regressions | `docs/audit/jados-ranking/`, `tests/meals/jados-*`, `scripts/ranking/` | merged `707120b`; lead reran 979 pass + 4 `it.fails` (each fails on its intended assertion); replay byte-identical on two runs, 0 hard-rule breaches, 0 Avoid hits | `b3140f7` `f7d51e3` |
| D | Gemini 4 Neon (ran `gemini-4-neon-high`) | Baskets and prices | `docs/audit/jados-shopping/`, `tests/shopping/jados-*` | merged `fed8301`; Opus review: JD-001 BLOCK (reverted `d290fe7`), JD-002/JD-003 SHIP | `6ad574d` `0acfc1e` `00de0b1` `b6fe37e` `9d24dcb` |
| E | Claude Opus 5.5, high | Session continuity, energy, time zones | `docs/audit/jados-health/`, `tests/health/jados-*` | merged `b78170f`; lead reran 458 pass + 13 `it.fails` (each fails on its intended assertion); tests and docs only | `c3eb351` `8860c68` `b3da619` |
| F | Gemini 4 Neon (ran `gemini-4-neon-high`) | Community access boundaries | `docs/audit/jados-social/`, `tests/social/jados-*` | merged `5e1e97d`; lead reran 100 pass + 16 `it.fails` (each fails on its intended assertion), tsc clean; Opus review done: one BLOCK and one WARN, both patched by the lead in `32292b4` | `e606447` `2e0a30c` `9ac4801` `f4fe213` `995f3be` `18196c4` `8c16b6b` |

## Lanes, wave 3 (started 2026-12-13)

The navigation rebuild (gate 02, JB-001/002/004/005/006/007/009) waits for lane A's signed-in baseline of the current dock. These slices do not touch those screens.

| Lane | Model | Scope | Status |
| --- | --- | --- | --- |
| W3-D1 | Gemini 4 Neon, high | 04a: strict store comparison (JD-007), pantry question on the list (JD-005 UI) | running |
| W3-E1 | Claude Opus 5.5, high | 05a: shared session record and lifting data layer, no screen (GAP-01, GAP-02); migration `20270116090000` | running |
| W3-G1 | Gemini 4 Neon, high | 03: action inventory and parity checks | running |

Reproduced defects that a lane does not fix stay executable as `it.fails("<ID> …")` tests, so CI stays green and the defect cannot be forgotten. A fix turns the `it.fails` into a normal test.

## Findings

| ID | Source | Case | Severity | Expected | Actual | Evidence | Gate | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| L-001 | Lead | Local setup | S3 | `supabase start` brings a stale local volume up to date | Start fails its health check: `config.toml` exposes schema `social` before the migration that creates it is applied; 12 migrations were pending locally | `supabase migration up --local` applied `20270112090000` … `20270114090300`, then PostgREST reloaded (REST 200) | 01 | worked around; documented |
| L-002 | Lead | Harness safety | S2 | Local harnesses cannot reach production | The agent shell exports production `SUPABASE_URL` and a service-role key from the vault; a harness that read them would hit production | Every lane brief unsets them; harnesses must refuse non-loopback URLs (existing walk already does) | 01 | contained by procedure |

| L-003 | Lead | Local test runtime | S3 | Local suite matches CI | On the agent shell's default Node 24, `tests/speed/optimistic-commit.test.ts` fails 111 of 153 (IndexedDB). Under Node 22.18 (the repo's engine) 153/153 pass; CI on `90136a9` is green. Base full run on Node 24: 18,466 passed, 112 failed, 1,794 skipped | `mise exec node@22.18.0 -- pnpm exec vitest run tests/speed/optimistic-commit.test.ts` | 01 | not an app defect; all lanes run on Node 22 |
| L-004 | Lead | Spend safety | S2 | A local dev server makes no paid model calls | The shell also exports `OPENROUTER_API_KEY` and `TYPESAFE_API_KEY`; a dev server started from it would make metered coach and Jev calls | Lanes A and B start Next with an allowlisted environment; the Dash natural-language path is a recorded GAP in this wave | 01 | contained by procedure |
| JD-001 | Lane D | A3 pack rounding | — | (lane) A positive need below 0.001 g buys one pack | Rounded to 0 packs and $0 | `tests/shopping/jados-units-packaging.test.ts` | 04a | not a defect: Opus review showed the fix over-buys a 500 g pack for 0.0001 g of rounding residue (audit A018 rule); reverted `d290fe7`, scenario pinned as a regression test |
| JD-002 | Lane D | A3 store choice | S2 | Regeneration keeps a line's explicit store | `storePlaceId` dropped | `jados-store-persistence.test.ts` | 04a | fixed `0acfc1e`; Opus review SHIP |
| JD-003 | Lane D | A3 store choice | S2 | Pricing uses a line's chosen store when no session store is set | Newer quote from another store won | `jados-pricing-quotes.test.ts` | 04a | fixed `00de0b1`; Opus review SHIP; Value caption updated `d290fe7` |
| JD-004 | Lane D | Online-only boundary | S3 | Delete/restore of a non-synced entity cannot be queued offline | Client queued it; server enum would reject it on push | `jados-online-only-outbox.test.ts` | 04c | fixed by lead `8fe3593`; 1,086 outbox-related tests pass |
| JD-005 | Lane D | A3 pantry | S2 | Pantry older than 14 days is asked about | Still subtracted (TS and SQL `recipe_accept_preview`) | `jados-regeneration-pantry-scaling`, `aggregate.test.ts`, `jados-pantry-freshness-sql` | 04a | fixed `141f2ea` (TS + SQL, migration `20270115090000`) by W2-D1 (Gemini), merged `fe90350`; lead confirmed the test fails on the old source; migration applied to the LOCAL stack only: up, re-run (no-op), down (function md5 back to the original), up again; local DB shopping specs 800 pass; Opus review done (BLOCK, fixed): the preview and SQL agree on 14 and 15 day stock on the local stack, and that DB test fails with the migration down; a pantry lock now asks "Confirm you still have …" (`bcf3bed`). The planner cached its date formatter: 1,796 to 119 ms on a synthetic 60 recipe, 60 pantry row, 21 slot plan (24 ms before wave 2). The answer button from day 15 is with W3-D1. **Apply the migration immediately before the code goes live: each side refuses the other's old stock figure, so accepts fail in the gap** |
| JD-006 | Lane D | A3 pantry | S2 | A checked line reopens when its buy quantity grows | Stays checked (TS and SQL) | `jados-regeneration-pantry-scaling`, `jados-pantry-freshness-sql` | 04a | fixed `b7dc248` (TS + SQL, same migration) by W2-D1 (Gemini), merged `fe90350`; lead confirmed the test fails on the old source; Opus review done (BLOCK, fixed): the preview refused Accept for exactly the lines this rule reopens; it now accepts and says why (`bcf3bed`). Lead decision: stock that only aged also takes the mark off, because keeping it would hide the amount to buy if the stock is gone |
| JD-007 | Lane D | A3 compare | S2 | Single-store comparison never borrows another store's quote | Falls back to other stores (pinned by Phase 20 D3 test) | `it.fails` | 04a | open; needs a strict comparison API |
| JD-008 | Lane D | A3 loose produce | S3 | Avocado, cucumber, lemon, lime have per-item weights | `null` | `jados-units-packaging.test.ts` | 04a | fixed `375551f` (USDA SR Legacy single-item weights) by W2-D1 (Gemini), merged `fe90350`; lead confirmed the test fails on the old source; Opus review done, no finding to fix |
| JD-009 | Lane D | A3 scale 2→4 | S3 | Dinner scales without scaling breakfast | Diners are period-wide only | `it.fails` | 04a | open; contract change |
| JD-010 | Lane D | Legacy price path | S2 | Flag-off path rejects stale and $0 quotes | Accepted (path frozen by Phase 20 D1) | `it.fails` | 04a | open |
| JD-011 | Lane D | 04a export | S3 | Export keeps store groups, units, checked amounts | Flat text | `jados-regeneration-pantry-scaling`, `quick-add.test.ts` | 04a | fixed `42b2ee8` by W2-D1 (Gemini), merged `fe90350`; lead confirmed the test fails on the old source; lead fix `501a49f`: the Share button passed no stores, so headings would have been raw place ids; now flat without stores, unknown ids under No store; Opus review done, notes only |
| JF-001 | Lane F | 07a 18+ affirmation | S1 | Social routes need an explicit 18+ affirmation | Fell back to a settings birth date; `adult_verified=false` ignored | `tests/social/jados-auth-affirmation.test.ts` | 07a | fixed `e606447`; Opus review SHIP |
| JF-002 | Lane F | 07a opt-out | S1 | An opted-out account gets 403 on every social route | `social_opted_in` read but never checked | `jados-auth-opt-out.test.ts` | 07a | fixed `2e0a30c`; Opus review SHIP |
| JF-003 | Lane F | 07a minor signals | S1 | A `minor_under_18` profile or a minor birth year denies social access; a read failure fails closed | Never read | `jados-auth-minor-conflict.test.ts` | 07a | fixed `9ac4801`; Opus review WARN: exact-year match locked out adults whose year came from a typed age; lead patched `32292b4` (year or year + 1), test JF-003e |
| JF-006 | Lane F | 07a clock | S1 | A client `?date=` cannot advance a teen past their birthday | Honoured within ±1 day of UTC | `jados-auth-clock-spoof.test.ts` | 07a | fixed `f4fe213`; Opus review BLOCK: the stored zone is client-written, so a teen could pass ~22 h early; lead patched `32292b4` (age check dated by UTC-12), test JF-006c |
| JF-007 | Lane F | 07a revocation | S1 | A profile with `is_adult=false` stays denied | Silently flipped back to adult | `jados-auth-revoked-profile.test.ts` | 07a | fixed `995f3be`; Opus review SHIP (one PUT could undo it: JF-012) |
| JF-004 | Lane F | 07a profile read | S1 | `GET /api/social/profile` shows only private setup status to an unverified, minor or opted-out account | Reports adult, signs the avatar, writes badges | `jados-route-defects.test.ts` | 07a | fixed `fcac368` by W2-F1 (Gemini), merged `ece936f`; lead confirmed the test fails on the old source; Opus review pending |
| JF-005 | Lane F | 07a profile write | S1 | `PUT /api/social/profile` denies minor signals, suspension and date spoof; has an exit path | Body birth date overrides minor signals; self-reactivates; hardcodes opt-in | `jados-route-defects.test.ts` | 07a | fixed `66bfaa7` by W2-F1 (Gemini), merged `ece936f`; lead confirmed the test fails on the old source; Opus review pending |
| JF-008 | Lane F | 07b launch restriction | S1 | Free-text comments and DMs stay launch-restricted until moderation, recipient opt-in, caps, cooldowns and a kill switch exist | Live for every adult member (201) | `jados-route-defects.test.ts` | 07b | fixed: server 403 unless `JADOS_SOCIAL_FREE_TEXT=on` (default off) `9f9086b` by W2-F1 (Gemini), merged `ece936f`; lead confirmed the test fails on the old source; Opus review pending; client `b5b393f` |
| JF-009 | Lane F | 07a accolades | S2 | Accolade reads and writes follow the 07a gate (or the spec splits private accolades out) | `requireUser` + RLS only | `it.fails` | 07a | open; needs a spec reading |
| JF-010 | Lane F | Lifecycle | S2 | Account delete and media sweep remove `social-media` objects; deactivated peers' DMs hidden; no weight milestone under an eating-disorder rate hold | None of the three | `jados-care-and-background`, `jados-route-defects` | 07a | fixed `e5d1692`, `2dadef1`, `e219cf6` by W2-F1 (Gemini), merged `ece936f`; lead confirmed the test fails on the old source; Opus review pending |
| JF-011 | Lane F | Client revocation | S1 | Community clears posts and closes comment/DM sheets on a 403 | Stale content stays rendered | `jados-client-revocation.test.ts` | 07a | fixed by W2-F2 (Gemini) `b5b393f`, merged `13054d2`; lead confirmed all 3 tests fail on the old components |
| JE-001 | Lane E | A5 double energy | S2 | HealthKit and a Health Auto Export total of the same Apple Health energy count once | Counted twice (1,200 kcal for 600); only Oura is kept separate (`lib/health/daily.ts:111`) | `tests/health/jados-duplicates.test.ts` | 05a, 06 | fixed `1d86824` by W2-E1 (Gemini), merged up to `3550b19`; lead confirmed the test fails on the old source; Opus review done (SHIP WITH FIXES). Accepted limit, pinned by a test: a day split between two Apple providers counts the larger total, so it can read low |
| JE-002 | Lane E | A5 duplicate session | S3 | A synced session and its hand-logged copy count once | Week summary shows 2 sessions | `jados-duplicates` | 05a | fixed `7d5808e` by W2-E1 (Gemini), merged up to `3550b19`; lead confirmed the test fails on the old source; Opus review done (SHIP WITH FIXES): touching sessions were merged and a copy's energy was lost; a copy must now share half of the shorter session (`5d0c5e0`) |
| JE-003 | Lane E | A5 retry | S3 | A retried phone quick log saves once | `presetWorkout` sends no request id; saved twice | `jados-duplicates` | 05a | fixed `abc23d5` by W2-E1 (Gemini), merged up to `3550b19`; lead confirmed the test fails on the old source; Opus review done (SHIP WITH FIXES): a new id per tap still saved twice; the tap after a failed save now re-sends the same session (`5d0c5e0`). **Migration `20270114090000` must reach production before this code** |
| JE-004 | Lane E | A5 MCP retry | S3 | MCP `log_workout` passes a request id | Schema drops it | `jados-duplicates` | 05a | fixed `7cc0ab2` by W2-E1 (Gemini), merged up to `3550b19`; lead confirmed the test fails on the old source; Opus review done (SHIP WITH FIXES) |
| JE-005 | Lane E | A5 travel | S3 | A delayed import after travel stays on the local day it was recorded | Filed under the zone at sync time | `jados-timezones` (×2) | 05a, 06 | open; **owner ruling**: recorded zone or sync zone wins |
| JE-006 | Lane E | A5 MCP zone | S3 | MCP `log_workout` with no zone uses the account zone | Uses UTC | `jados-timezones` | 05a | fixed `c4ad7bd` by W2-E1 (Gemini), merged up to `3550b19`; lead confirmed the test fails on the old source; Opus review done (SHIP WITH FIXES): a failed zone read saved under UTC; it now saves nothing and reports an error (`5d0c5e0`) |
| JE-007 | Lane E | DST | S4 | `dayProgress` measures real elapsed time on DST days | 0.125 / 0.0625 instead of 0.087 / 0.100 | `jados-timezones` (×2) | 06 | fixed `8545fb7` by W2-E1 (Gemini), merged up to `3550b19`; lead confirmed the test fails on the old source; Opus review done (SHIP WITH FIXES) |
| JE-008 | Lane E | 06 unknown energy | S3 | A synced workout with unknown energy adds 0 or a labelled estimate | Adds 300 kcal from `DEFAULT_KCAL_PER_MIN` | `jados-unknowns-corrections` | 06 | open; **owner ruling** |
| JE-009 | Lane E | 06 unknown energy | S4 | A week with no energy figure reports unknown | 0 | `jados-unknowns-corrections` | 06 | fixed `3550b19` by W2-E1 (Gemini), merged up to `3550b19`; lead confirmed the test fails on the old source; Opus review done (SHIP WITH FIXES), no finding here |
| JE-010 | Lane E | 06 unknown energy | S4 | Liquid `loadKcal` unknown is null | 0 | `jados-unknowns-corrections` | 06 | open; lead left `5cd3384` unmerged: the iPhone app decodes `loadKcal` as a non-optional `Double` (`apple/MealCompanion/Sources/MealCore/Models.swift:1046`), so a null fails the whole Liquid response. The app must accept null first |
| JE-011 | Lane E | 06 protein rule | S3 | Plan §06: "A calorie adjustment never moves the protein portion" | Liquid adds up to 10 g protein on a heavy strength day (documented exception, `docs/code-map.md` row 22; Liquid does not feed plate portions) | `jados-protein` | 06 | open; **owner ruling**: drop the bonus or write the exception into the rule |
| JE-012 | Review W2-E1 | A5 MCP zone | S3 | MCP `log_sleep` with no zone uses the account zone | Uses UTC (same cause as JE-006) | `jados-timezones` (×2) | 05a | found by the Opus review (pre-existing); fixed by the lead with JE-006's zone rule; both tests fail on the old source |
| GAP-01…03 | Lane E | 05a / 05b | — | 05a: sets, reps, load, rest timer, distance, one shared open/paused session across devices; 05b: live workout, GPS | Missing (05b entirely) | Pinned as passing "gap" tests that fail when the feature lands; `docs/audit/jados-health/2026-12-12-05a-05b.md` | 05a, 05b | build work |
| JC-001 | Lane C | A1/A2 restricted cohorts | S2 | Halal and kosher accounts get plates from plain plant foods | 0 eligible foods: every food needs a certificate and nothing produces one (`verifiedPreferenceFlags`) | `it.fails` in `tests/meals/jados-restricted-cohorts.test.ts` | 01, 03 | open; **owner ruling + religious-rule review** |
| JC-002 | Lane C | Menu claim | S3 | Plan §Admission: a "gluten-free" menu claim without evidence stays unverified and out of eligible results | Still one of 3 picks with "Ask about gluten, wheat" | `jados-claims` | 03 | lead ruled by the plan text: defect; fixed `f83c260` by W2-C1 (Gemini), merged `fd798c5`; lead confirmed the test fails on the old source; only ever drops dishes; Opus review pending |
| JC-003 | Lane C | Swap | S3 | A calorie change never moves the protein portion (AGENTS.md guarded rule) | Saved-meal swap 500→700 kcal moves protein 45→62 g | `jados-swaps` | 03 | fixed `e324f4c` by W2-C1 (Gemini), merged `fd798c5`; lead confirmed the test fails on the old source; carbs and fat scale, a meal that cannot fit is left out; Opus review pending |
| JC-004 | Lane C | Meal count | S3 | No identical plate twice in one day | Vegetarian at 4–5 meals: 30/30 days repeat | `jados-meal-count` | 03 | open; a fix changes `planDay` output for pref-0 accounts, which AGENTS.md pins byte-identical to Phase 17 — needs a ranking ruling |
| JC-005 | Lane C | Avoid family | S4 | — | Avoid "Chicken breast" still admits chicken thigh (family = first comma segment) | passing pin | — | by spec; product note |
| JC-006 | Lane C | Kosher closed world | S4 | Meat/dairy plate rule in the closed world too | Not applied; unreachable while JC-001 stands | probe only | — | open, latent |
| JC-007 | Lane C | Test coverage | S3 | Kosher acceptance test goes through real admission | `tests/helpers/open-snapshot.ts` admits Favored foods without a verdict | `tests/meals/open-world-layout.test.ts` (JC-007) | 01 | fixed `b112a24` by W2-C1 (Gemini), merged `fd798c5`; the lane had turned the 365-date meat/dairy check into an expected failure; lead restored it as a live test on a certified kosher pool `ec6b662` |
| JF-012 | Opus review | 07a revocation | S2 | A moderator's `is_adult = false` survives a profile save | `PUT /api/social/profile` upserts `is_adult: true` unconditionally | `jados-route-defects.test.ts` | 07a | fixed `66bfaa7` (test JF-005e) by W2-F1 (Gemini), merged `ece936f`; lead confirmed the test fails on the old source; Opus review pending |
| JB-001…018 | Lane B | Gate 02 shell | S2 (lane said S1; lead re-rated: layout and navigation, no safety or data risk) | Four destinations, one primary action, Dash persistent, dock never covers content | Legacy Today/Body/Foods/Settings dock; Community hides the global dock and Dash; Today shows ~14 controls above the fold and stacks the Round 3 surface over the legacy day card; 44 px targets reset to 0 in two places; Dash opens `/coach` instead of an in-context sheet | `docs/audit/jados-ui/baseline-review.md`, `route-state-matrix.md` (123 rows, 24/24 routes) | 02 | open; JB-008, JB-010, JB-011, JB-012 fixed by W2-B1 (Gemini, merged `c41ae42`…`42f1cd7`; lead read the full diff and moved the feed-filter CSS to `role=group`); JB-001/002/004/006/007/009 remain `it.fails` |

Local backend note: the stack started from an existing local volume (no backup taken; local data only). The lead applied the 12 pending branch migrations to it with `supabase migration up --local` and started the stack with `--ignore-health-check`; all nine containers then reported healthy. L-001 is also a deploy-order hazard: `config.toml` exposes `social` before the migration that creates it exists in a target database.

## A1–A9 baseline coverage

Each case gets a recorded result for every available step, or a named owner and future gate.

| Case | Wave 1 evidence | Owner | Paired replay |
| --- | --- | --- | --- |
| A1 fresh start, skip permission, switch profile | Lane A, human + agent paths | A | wave 1 |
| A2 3→5 meals, swap, log, undo | Lane A paths; Lane C admission/pin/swap unit cases | A, C | wave 1 |
| A3 scale 2→4, pantry, compare, export | Lane D unit cases and 04a–d capability gaps | D | wave 2 on Lane A harness |
| A4 nearby lunch, denied location | Lane C menu-claim admission; Lane D capability gaps | C, D | wave 2 |
| A5 lift/run, lock, interrupt, import | Lane E unit cases and 05a/05b capability doc | E | wave 2 (05a only; 05b needs a device) |
| A6 setting, reminder, revoke, retry | Lane A paths | A | wave 1 |
| A7 fatigue/coffee/chart, remove a source | none yet | unassigned | wave 2 |
| A8 creator adapt, club, block, retract | Lane F boundary matrix; Lane C creator claims | F, C | wave 2 |
| A9 household, automation, checkout, refund | GAP expected (no household or checkout capability); Lane D records it | D | held until 04c/08 |

## Gate 01 scorecard

Frozen values do not exist yet. Per the plan, QA and the ranking owner freeze a dated scorecard (sample counts, cohorts, usefulness lift, latency, price coverage, quote age, match precision) before any evaluation. Lane C supplies a PROPOSED draft. Until frozen: no threshold, no promotion.

| Gate | Required cases | State |
| --- | --- | --- |
| 01 | Inventory + paired register, every case has a result or a named owner and gate | in progress |
| 02 | A1 + deep links, A2 logging, A6 settings | not started |
| 03 | A1, A2, A6 in full, A7 evidence and permissions | not started |
| 04a | A3 with price modes, A4 with denied access | not started |
| 05a | A5 lift and manual/import | not started |
| 06 | A7 charts, full-day replay A1–A7 | not started |
