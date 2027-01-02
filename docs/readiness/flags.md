# Rollout switches

Names only, never values of secrets. "Last record" is the newest production state written down in this
repository, with its date. Nothing here was read from production for this table, and a record can be
stale. Before relying on one, the owner checks the names in Vercel. `tests/ops/flags-record.test.ts`
fails when `app/`, `lib/`, `components/`, `middleware.ts` or `next.config.ts` reads a name off `env` that has
neither a row here nor a place in the test's list of keys, addresses and limits. It does not see a name
built at run time or passed to a helper as a string.

`NEXT_PUBLIC_*` switches are fixed at build time, so a change needs a redeploy.

| Switch | On when | Last record of production |
|---|---|---|
| `ACCOUNT_DELETION_ENABLED` | exactly `1` | Not recorded |
| `CAPTURE_METHODS` | list of `text`, `voice`, `label`, `photo`. When unset, the capture route reads `NEXT_PUBLIC_CAPTURE_METHODS`; the app's capability list does not | Name set, 2026-09-19 (value not recorded) |
| `CATALOG_SEARCH_RERANK` | exactly `1` | Not recorded |
| `CHEF_PARTNERS_ENABLED` | exactly `1` | Not recorded |
| `CHEF_REVIEWER_USER_IDS` | list of account ids; no `*` | Not recorded |
| `CHEF_STATES` | list of two-letter states where chefs may be listed; empty opens none | Not recorded |
| `COACH_ACTIVITY_CONTEXT_ENABLED` | exactly `true` | Not recorded |
| `COACH_ENABLED` | `1` or `true` | Name set, 2026-09-19 (value not recorded) |
| `COACH_PROVIDER` | exactly `openrouter`, with a key and `OPENROUTER_ATTESTED`; otherwise Gemini | Not recorded |
| `CONDITION_PACKS_ENABLED` | exactly `1` | Not recorded |
| `DEV_SIGN_IN_EMAIL` | an email address, on a local `next dev` server only | Not recorded |
| `ESTIMATOR_ENABLED` | any non-empty value, `0` and `false` included | Name set, 2026-09-19 (value not recorded) |
| `FEATURE_SCAN` | `1` or `true`. When unset, the server reads `NEXT_PUBLIC_FEATURE_SCAN` in its place. The home screen's scan button reads only that one | Not recorded |
| `GEMINI_BILLING_ATTESTED` | exactly `1`, with `HEALTH_CONTEXT_PROVIDER`: health content may be sent to the model | Not recorded |
| `HEALTH_CONTEXT_PROVIDER` | exactly `gemini`, with `GEMINI_BILLING_ATTESTED` | Not recorded |
| `HEALTH_INGEST_ENABLED` | the health routes, Oura job and Connect Oura button: any non-empty value (ingest also reads `0` and `false` as off). Onboarding's device step: `1` or `true` | Unset, 2026-09-19 |
| `HOUSEHOLD_PLAN_ENABLED` | exactly `1`, with membership on | Not recorded |
| `JADOS_LIVE_MENU_FEED_ENABLED` | exactly `1` | Not recorded |
| `JADOS_SOCIAL_FREE_TEXT` | exactly `on` | Not recorded |
| `JEV_HEALTH_GATE` | exactly `1`: health text is kept off Jev | Not recorded |
| `MEMBERSHIP_ENABLED` | exactly `1`, with a matching provider key | Not recorded |
| `NEXT_PUBLIC_ACTIVITY_PROMPT_UI` | exactly `true` | Not recorded |
| `NEXT_PUBLIC_CAPTURE_METHODS` | the same list as `CAPTURE_METHODS`; the phone's capture buttons read this one | Not recorded |
| `NEXT_PUBLIC_CATALOG_SEARCH` | exactly `1` | Name set, 2026-09-19 (value not recorded) |
| `NEXT_PUBLIC_CHAT_ONBOARDING` | exactly `1` | `0`, 2026-10-08 (`docs/handoffs/2026-10-08-stopping-point.md`) |
| `NEXT_PUBLIC_DESIGN_GALLERY_OPEN` | exactly `1`, outside production: design galleries open signed out | Not recorded |
| `NEXT_PUBLIC_ESTIMATOR_UI` | any non-empty value | Name set, 2026-09-19 (value not recorded) |
| `NEXT_PUBLIC_FEATURE_SCAN` | the home screen's scan button: exactly `1`. The server, while `FEATURE_SCAN` is unset: `1` or `true` | Not recorded |
| `OPENROUTER_ATTESTED` | exactly `1`: user content may be sent to OpenRouter | Not recorded |
| `OPEN_WORLD_ENABLED` | exactly `1`, and the account is released | Unset, 2026-10-08 |
| `OPEN_WORLD_HOLD_USER_IDS` | list of account ids held closed | Not recorded |
| `OPEN_WORLD_USER_IDS` | list of account ids, or `*`; empty releases nobody | Not recorded |
| `PARTNER_TERMS` | a valid JSON list of partner terms; needs membership on; unset records no referral | Not recorded |
| `PRICE_BOOK_ENABLED` | `1`, `true` or `on` | Off, per `docs/specs/phase-20-meal-shopping-assist-2a.md` (undated) |
| `REBALANCE_PANEL_USER_IDS` | list of account ids, or `*` | Not recorded |
| `RECEIPT_SCAN_ENABLED` | `1`, `true` or `on` | Off: waits for migrations `20270205090000` and `20270205090100`. The owner accepted `docs/decisions/2026-12-31-receipt-photo-privacy-boundary.md` on 2026-12-31 |
| `RECIPE_PLANNING_USER_IDS` | list of account ids, or `*` | Not recorded |
| `REFUND_REQUEST_DAYS` | a whole number of days; unset shows no refund button and no list | Not recorded |
| `SHARED_PRICES_ENABLED` | `1`, `true` or `on`; needs `RECEIPT_SCAN_ENABLED` | Off: waits for migration `20270206090000`, per `docs/decisions/2026-12-31-shared-store-prices.md` |
| `SOCIAL_REVIEWER_USER_IDS` | list of account ids; no `*`. Empty: nobody can act on Community reports | Not recorded |
| `SUGGEST_VETO_LIVE` | exactly `1` | Not recorded |
| `SUPPORT_REVIEWER_USER_IDS` | list of account ids; no `*`. Empty: nobody can read the messages from Settings in the app | Off: waits for migration `20270222090000` |
| `SUPPORT_REPLY_TEMPLATES` | list of approved reply templates; unset sends no reply | Not recorded |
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
