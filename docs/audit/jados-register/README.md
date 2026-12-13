# JADOS audit register · Gate 01

Cross-lane defect register and gate scorecard for [the master plan](../../plans/2026-12-12-jados-master-plan.md), section 01. The lead owns this file. Lanes own their own folders and report findings here through the lead.

- Base: `feat/meal-companion-upgrade` at `90136a9` (handoff commit).
- Backend: one local Supabase stack (`project_id = meal-companion`, API `127.0.0.1:54321`, Mailpit `127.0.0.1:54324`). Synthetic accounts only. No production reads or writes.
- Result words: PASS, FAIL, GAP (capability missing), BLOCKED (cannot run here), UNTESTED.

## Lanes, wave 1 (started 2026-12-12)

| Lane | Model | Scope | Evidence folder | Status | Commit |
| --- | --- | --- | --- | --- | --- |
| A | Claude Opus 5.5, high | Paired human/agent replay A1, A2, A6 | `docs/audit/jados-replay/`, `scripts/readiness/`, `tests/readiness/` | running | — |
| B | Gemini 4 Neon, high | Route/state matrix, UI accessibility | `docs/audit/jados-ui/`, `tests/ui/jados-*` | running | — |
| C | Claude Opus 5.5, high | Ranking and admission regressions | `docs/audit/jados-ranking/`, `tests/meals/jados-*` | running | — |
| D | Gemini 4 Neon, high | Baskets and prices | `docs/audit/jados-shopping/`, `tests/shopping/jados-*` | running | — |
| E | Claude Opus 5.5, high | Session continuity, energy, time zones | `docs/audit/jados-health/`, `tests/health/jados-*` | running | — |
| F | Gemini 4 Neon, high | Community access boundaries | `docs/audit/jados-social/`, `tests/social/jados-*` | running | — |

Reproduced defects that a lane does not fix stay executable as `it.fails("<ID> …")` tests, so CI stays green and the defect cannot be forgotten. A fix turns the `it.fails` into a normal test.

## Findings

| ID | Source | Case | Severity | Expected | Actual | Evidence | Gate | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| L-001 | Lead | Local setup | S3 | `supabase start` brings a stale local volume up to date | Start fails its health check: `config.toml` exposes schema `social` before the migration that creates it is applied; 12 migrations were pending locally | `supabase migration up --local` applied `20270112090000` … `20270114090300`, then PostgREST reloaded (REST 200) | 01 | worked around; documented |
| L-002 | Lead | Harness safety | S2 | Local harnesses cannot reach production | The agent shell exports production `SUPABASE_URL` and a service-role key from the vault; a harness that read them would hit production | Every lane brief unsets them; harnesses must refuse non-loopback URLs (existing walk already does) | 01 | contained by procedure |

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
