# Rollout switches

Names only, never values of secrets. "Last record" is the newest production state written down in this
repository, with its date. Nothing here was read from production for this table, and a record can be
stale. Before relying on one, the owner checks the names in Vercel. `tests/ops/flags-record.test.ts`
fails when the code reads a switch that has no row here.

`NEXT_PUBLIC_*` switches are fixed at build time, so a change needs a redeploy.

| Switch | On when | Last record of production |
|---|---|---|
| `ACCOUNT_DELETION_ENABLED` | exactly `1` | Not recorded |
| `CAPTURE_METHODS` | list of `text`, `voice`, `label`, `photo` | Name set, 2026-09-19 (value not recorded) |
| `CATALOG_SEARCH_RERANK` | exactly `1` | Not recorded |
| `CHEF_PARTNERS_ENABLED` | exactly `1` | Not recorded |
| `CHEF_REVIEWER_USER_IDS` | list of account ids; no `*` | Not recorded |
| `COACH_ACTIVITY_CONTEXT_ENABLED` | exactly `true` | Not recorded |
| `COACH_ENABLED` | `1` or `true` | Name set, 2026-09-19 (value not recorded) |
| `CONDITION_PACKS_ENABLED` | exactly `1` | Not recorded |
| `ESTIMATOR_ENABLED` | any non-empty value, `0` and `false` included | Name set, 2026-09-19 (value not recorded) |
| `FEATURE_SCAN` | `1` or `true` | Not recorded |
| `HEALTH_INGEST_ENABLED` | the health routes and Oura job: any non-empty value. The app's device setup: `1` or `true` | Unset, 2026-09-19 |
| `HOUSEHOLD_PLAN_ENABLED` | exactly `1`, with membership on | Not recorded |
| `JADOS_LIVE_MENU_FEED_ENABLED` | exactly `1` | Not recorded |
| `JADOS_SOCIAL_FREE_TEXT` | exactly `on` | Not recorded |
| `MEMBERSHIP_ENABLED` | exactly `1`, with a matching provider key | Not recorded |
| `NEXT_PUBLIC_ACTIVITY_PROMPT_UI` | exactly `true` | Not recorded |
| `NEXT_PUBLIC_CATALOG_SEARCH` | exactly `1` | Name set, 2026-09-19 (value not recorded) |
| `NEXT_PUBLIC_CHAT_ONBOARDING` | exactly `1` | `0`, 2026-10-08 (`docs/handoffs/2026-10-08-stopping-point.md`) |
| `NEXT_PUBLIC_ESTIMATOR_UI` | any non-empty value | Name set, 2026-09-19 (value not recorded) |
| `OPEN_WORLD_ENABLED` | exactly `1`, and the account is released | Unset, 2026-10-08 |
| `OPEN_WORLD_HOLD_USER_IDS` | list of account ids held closed | Not recorded |
| `OPEN_WORLD_USER_IDS` | list of account ids, or `*`; empty releases nobody | Not recorded |
| `PRICE_BOOK_ENABLED` | `1`, `true` or `on` | Off, per `docs/specs/phase-20-meal-shopping-assist-2a.md` (undated) |
| `REBALANCE_PANEL_USER_IDS` | list of account ids, or `*` | Not recorded |
| `RECIPE_PLANNING_USER_IDS` | list of account ids, or `*` | Not recorded |
| `SUGGEST_VETO_LIVE` | exactly `1` | Not recorded |
| `TASTE_CHIPS_ENABLED` | exactly `1` | `1`, set 2026-10-07 |

## Env names from the last comparison

The 2026-09-19 comparison (`docs/readiness/2026-09-19/03-env.md`) found three names in production that
`.env.example` did not list:

- `HEALTH_INGEST_TOKEN`: no code reads it. It is left out of `.env.example`. The owner removes it from Vercel.
- `NOUS_COACH_MODEL_ID`, `NOUS_REVIEW_MODEL_ID`: removed from production on 2026-10-08.

The comparison with Vercel was not run again for this table. The same report also lists some legacy
token and switch names that no code reads now; the owner checks whether they are still there.

## Names the platform or the build sets

`NODE_ENV`, `PORT`, `VERCEL`, `VERCEL_*`, `NEXT_PUBLIC_BUILD_SHA` and `NEXT_PUBLIC_DEV_FRESHNESS` are not
set by hand, so `.env.example` leaves them out.
