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
| C | Claude Opus 5.5, high | Ranking and admission regressions | `docs/audit/jados-ranking/`, `tests/meals/jados-*` | running | — |
| D | Gemini 4 Neon (ran `gemini-4-neon-high`) | Baskets and prices | `docs/audit/jados-shopping/`, `tests/shopping/jados-*` | merged `fed8301`; lead verified; Opus review of the 3 lib fixes running | `6ad574d` `0acfc1e` `00de0b1` `b6fe37e` `9d24dcb` |
| E | Claude Opus 5.5, high | Session continuity, energy, time zones | `docs/audit/jados-health/`, `tests/health/jados-*` | running | — |
| F | Gemini 4 Neon, high | Community access boundaries | `docs/audit/jados-social/`, `tests/social/jados-*` | running | — |

Reproduced defects that a lane does not fix stay executable as `it.fails("<ID> …")` tests, so CI stays green and the defect cannot be forgotten. A fix turns the `it.fails` into a normal test.

## Findings

| ID | Source | Case | Severity | Expected | Actual | Evidence | Gate | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| L-001 | Lead | Local setup | S3 | `supabase start` brings a stale local volume up to date | Start fails its health check: `config.toml` exposes schema `social` before the migration that creates it is applied; 12 migrations were pending locally | `supabase migration up --local` applied `20270112090000` … `20270114090300`, then PostgREST reloaded (REST 200) | 01 | worked around; documented |
| L-002 | Lead | Harness safety | S2 | Local harnesses cannot reach production | The agent shell exports production `SUPABASE_URL` and a service-role key from the vault; a harness that read them would hit production | Every lane brief unsets them; harnesses must refuse non-loopback URLs (existing walk already does) | 01 | contained by procedure |

| L-003 | Lead | Local test runtime | S3 | Local suite matches CI | On the agent shell's default Node 24, `tests/speed/optimistic-commit.test.ts` fails 111 of 153 (IndexedDB). Under Node 22.18 (the repo's engine) 153/153 pass; CI on `90136a9` is green. Base full run on Node 24: 18,466 passed, 112 failed, 1,794 skipped | `mise exec node@22.18.0 -- pnpm exec vitest run tests/speed/optimistic-commit.test.ts` | 01 | not an app defect; all lanes run on Node 22 |
| L-004 | Lead | Spend safety | S2 | A local dev server makes no paid model calls | The shell also exports `OPENROUTER_API_KEY` and `TYPESAFE_API_KEY`; a dev server started from it would make metered coach and Jev calls | Lanes A and B start Next with an allowlisted environment; the Dash natural-language path is a recorded GAP in this wave | 01 | contained by procedure |
| JD-001 | Lane D | A3 pack rounding | S2 | A positive need below 0.001 g buys one pack | Rounded to 0 packs and $0 | `tests/shopping/jados-units-packaging.test.ts` | 04a | fixed `6ad574d` (review pending) |
| JD-002 | Lane D | A3 store choice | S2 | Regeneration keeps a line's explicit store | `storePlaceId` dropped | `jados-store-persistence.test.ts` | 04a | fixed `0acfc1e` (review pending) |
| JD-003 | Lane D | A3 store choice | S2 | Pricing uses a line's chosen store when no session store is set | Newer quote from another store won | `jados-pricing-quotes.test.ts` | 04a | fixed `00de0b1` (review pending) |
| JD-004 | Lane D | Online-only boundary | S3 | Delete/restore of a non-synced entity cannot be queued offline | Client queued it; server enum would reject it on push | `jados-online-only-outbox.test.ts` | 04c | fixed by lead `8fe3593`; 1,086 outbox-related tests pass |
| JD-005 | Lane D | A3 pantry | S2 | Pantry older than 14 days is asked about | Still subtracted (TS and SQL `recipe_accept_preview`) | `it.fails` | 04a | open; needs SQL + TS change |
| JD-006 | Lane D | A3 pantry | S2 | A checked line reopens when its buy quantity grows | Stays checked (TS and SQL) | `it.fails` | 04a | open; needs SQL + TS change |
| JD-007 | Lane D | A3 compare | S2 | Single-store comparison never borrows another store's quote | Falls back to other stores (pinned by Phase 20 D3 test) | `it.fails` | 04a | open; needs a strict comparison API |
| JD-008 | Lane D | A3 loose produce | S3 | Avocado, cucumber, lemon, lime have per-item weights | `null` | `it.fails` | 04a | open |
| JD-009 | Lane D | A3 scale 2→4 | S3 | Dinner scales without scaling breakfast | Diners are period-wide only | `it.fails` | 04a | open; contract change |
| JD-010 | Lane D | Legacy price path | S2 | Flag-off path rejects stale and $0 quotes | Accepted (path frozen by Phase 20 D1) | `it.fails` | 04a | open |
| JD-011 | Lane D | 04a export | S3 | Export keeps store groups, units, checked amounts | Flat text | `it.fails` | 04a | open |
| JB-001…018 | Lane B | Gate 02 shell | S2 (lane said S1; lead re-rated: layout and navigation, no safety or data risk) | Four destinations, one primary action, Dash persistent, dock never covers content | Legacy Today/Body/Foods/Settings dock; Community hides the global dock and Dash; Today shows ~14 controls above the fold and stacks the Round 3 surface over the legacy day card; 44 px targets reset to 0 in two places; Dash opens `/coach` instead of an in-context sheet | `docs/audit/jados-ui/baseline-review.md`, `route-state-matrix.md` (123 rows, 24/24 routes) | 02 | open; 9 executable `it.fails` |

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
