# JADOS Shopping Capability Gaps (04a–04d)

Date: 2026-12-12 · Branch base: `feat/meal-companion-upgrade` (`90136a9`) · Lane D audit.
Master plan reference: [`docs/plans/2026-12-12-jados-master-plan.md`](../../plans/2026-12-12-jados-master-plan.md) §"04 · Shop and compare".

> **Live price source status: NONE VERIFIED.**
> No live retailer, grocery price feed, Instacart, Kroger, or menu-price provider is integrated or
> verified. `user_price_quotes` only accepts manual user entries (`source = 'manual'` hardcoded in
> `supabase/migrations/20270111090000_shopping_price_book.sql:94` and enforced by
> `lib/server/price-book.ts:4-5,107-113`), gated behind `PRICE_BOOK_ENABLED`
> (`lib/server/price-book.ts:21-31`). Nearby store discovery uses OpenStreetMap Nominatim + Overpass
> for store names/coordinates only (`lib/server/places.ts:34-35,232-387`), returning no inventory,
> SKUs, prices, pickup/delivery slots, or fulfillment availability.

---

## 1. Path 04a — Compare, Export, Share, and Offline In-Store

### Plan release condition
> **04a Export:** Share a list to another app, copy or use offline in-store.
> **Independent release condition:** Preview shared fields. Round-trip quantities, store groups and
> units. No partner dependency.
> **Gate 04a:** Case A3 including price modes (`Save money` / `Balanced` / `Premium`), case A4
> including denied access and unavailable provider.

### What exists
- **List model, regeneration and persistence:**
  - Period/line/window/pantry types and validation: `lib/shopping/types.ts:4-98`, `lib/shopping/validation.ts:16-52`.
  - Aggregation, batch deduplication, package rounding and manual line preservation: `lib/shopping/aggregate.ts:59-224` (with JD-001 sub-milligram pack fix at `:62` and JD-002 continuing-line `storePlaceId` preservation at `:185`).
  - Edited-line retention through preview: `lib/shopping/preserve.ts:6-14`.
  - Whole-period planner with personal `servingFraction` separate from `people * servingFraction`: `lib/shopping/planner.ts:196-333`.
- **Plain-text share and clipboard copy:**
  - `listAsText(title, lines)` formats open items (`☐ Name — X g (rule mark)`) and checked items (`☑ Name (rule mark)`): `lib/shopping/quick-add.ts:56-71`.
  - Share button calls `navigator.share` with clipboard fallback (`navigator.clipboard.writeText`) and confirmation toast: `components/ShoppingList.tsx:182-190,213-214`.
- **In-store Shop mode (online only):**
  - Full-screen in-store checklist with 56 px targets, section folding, wake lock, store selector, walk-order learning, and post-tick manual price entry: `components/shopping/ShopMode.tsx:53-320`, `lib/shopping/shop-mode.ts:13-66`, `lib/shopping/walk-order.ts:14-43`.
  - By-aisle and By-store list grouping with saved stores (up to 12 per account): `lib/shopping/by-store.ts:27-56`, `lib/shopping/saved-stores.ts:8-51`, `lib/server/stores.ts:64-180`, `components/ShoppingList.tsx:71-73,201-234`.
- **Manual price book & honest lower-bound meter:**
  - Pure price arithmetic, 30-day staleness cutoff, lower-bound `knownSubtotal`, `estimatedCheckoutAmount: null` when incomplete or `readComplete: false`, `overBudgetAtLeast`, matched/total `meterWords`: `lib/shopping/pricing.ts:41,136-388` (with JD-003 line `storePlaceId` preference at `:215`).
  - Pantry savings excluding stale/unpriced/checked rows and 11–14 day `"Still have it?"` expiry prompt: `lib/shopping/value.ts:34-106`, `components/shopping/PantryExtras.tsx:11-54`.
  - Preview and accept price summary wiring (flag-gated): `lib/server/preview-price.ts:40-71`, `lib/server/accept-price.ts:13-25`.
- **Coarse location / ZIP fallback & privacy:**
  - Typed ZIP/city geocode (Nominatim) + Overpass nearby grocery lookup with 2-decimal coordinate rounding and country gate: `lib/server/places.ts:107-138,232-387`, `components/shopping/build/StepStores.tsx:31-62,81-120`, `components/ShoppingControls.tsx:72-86,149-158`.
- **Dash / MCP shopping entry points:**
  - Coach action `add_to_shopping_list` (`lib/coach/actions/add-to-shopping-list.ts:35-73`) and `set_shopping_focus` (`lib/coach/actions/set-shopping-focus.ts`); MCP tools `list_shopping_lists`, `get_shopping_list`, `add_shopping_item`, `set_shopping_checked` (`lib/mcp/shopping-tools.ts:11-54`).

### What is missing
- **Export preview & lossless round-trip (JD-011):**
  - No preview sheet showing which fields will be shared before calling `navigator.share` / clipboard (`components/ShoppingList.tsx:182-190` shares immediately on tap).
  - `listAsText` (`lib/shopping/quick-add.ts:56-71`) omits store groups, aisle groups, pack counts/non-gram units, line notes, and quantities on checked items; there is no structured export/import format (CSV/JSON/Markdown) to round-trip quantities, store groups, and units.
- **Offline in-store list & ticks:**
  - Shopping tables (`shopping_periods`, `shopping_lines`, `shopping_pantry`, `shopping_purchase_windows`, `user_stores`, `user_price_quotes`) are absent from `lib/sync/types.ts:18-25` (`ENTITIES`) and IndexedDB (`lib/sync/idb.ts:77-90`), and `public/sw.js` does not cache shopping data.
  - Every shopping read and tick uses `accountFetch(..., { cache: "no-store" })` (`lib/shopping-client.ts:43`, `lib/shopping/price-book-client.ts:66`), so opening or ticking a list offline fails immediately.
- **Like-for-like store comparison & "never call a partial basket cheapest" (JD-007):**
  - No multi-store basket comparison engine exists. `pickQuote` (`lib/shopping/pricing.ts:146-151`) falls back to other stores' quotes when the requested store lacks a fresh quote, so per-store comparison cannot isolate missing items without cross-store leakage.
  - No taxes, delivery/pickup fees, membership conditions, availability flags, travel-cost tradeoff, or verified-vs-estimate price tier exist on `PriceBookQuote` (`lib/shopping/pricing.ts:15-33`).
- **`Save money` / `Balanced` / `Premium` shopping modes:**
  - Absent everywhere. `ShoppingPeriod.mode` (`lib/shopping/types.ts:12`, `lib/shopping/validation.ts:19`) only accepts `"simple" | "balanced"` (controlling recipe `activeMinutes` penalty in `lib/shopping/planner.ts:148`), with no price/travel/brand/quality optimization modes, brand preferences, or mode persistence.
- **Per-meal diner scaling & pantry/check edge cases:**
  - `ShoppingPeriod.people` (`lib/shopping/types.ts:10`, `lib/shopping/planner.ts:212,243,283`) is period-wide only; no per-slot diner count exists for scaling only dinner 2→4 in a multi-meal period (JD-009).
  - Stale pantry items (>14 days old) stop prompting `"Still have it?"` (`lib/shopping/value.ts:101-106`) yet remain silently subtracted in `lib/shopping/aggregate.ts:150-157` and SQL `recipe_accept_preview` (`supabase/migrations/20261128090000_recipe_plan_accept.sql:533-534`) (JD-005).
  - Removing a pantry item on a checked plan line does not reopen `checked` when `needGrams` is unchanged (JD-006; `lib/shopping/aggregate.ts:186` and SQL `:588`).
  - Common loose produce (`avocado`, `cucumber`, `lemon`, `lime`) lack `ONE_ITEM` regex matches in `foodItemGrams` (`lib/shopping/pricing.ts:86-97`) (JD-008).
  - Legacy `aggregateShopping.price` (`lib/shopping/aggregate.ts:193-222`, used when `PRICE_BOOK_ENABLED` is off) ignores quote staleness, allows `$0` quotes, and excludes manual lines (JD-010).
- **Travel vs saved areas & nearby lunch (A4):**
  - No separate temporary travel area vs saved home stores (`ShoppingRoot.tsx:90-109` and `StepStores.tsx:25-40` store one string in `localStorage` with no independent revoke/erase control).
  - No restaurant/menu/venue-hours lookup or nearby lunch flow exists.

---

## 2. Path 04b — Retailer Handoff

### Plan release condition
> **04b Retailer handoff:** Build the basket at a supported retailer and let the person finish there.
> **Independent release condition:** Prove product matching, uncovered lines, pickup/delivery
> availability and return flow. Opening a link is never an order receipt.
> **Gate 04b:** A3 retailer transfer.

### What exists
- Store identity persistence (`user_stores` with OSM `place_id` and per-line `store_place_id`): `lib/shopping/saved-stores.ts:12-21`, `lib/server/stores.ts:19-180`, `supabase/migrations/20270112090000_shopping_user_stores.sql:157-166`.
- Line-to-food canonical identity (`IngredientIdentity` with `foodRefId`, `foodDbId`, `catalogFoodRevisionId`, `purchaseState`, `variantKey`): `lib/shopping/types.ts:27-35`, `lib/shopping/ingredient-identity.ts:10-15`.
- Current food-rule marks on every shopping line (`ruleMark` blocked/unknown/null): `lib/shopping/rule-marks.ts`, `lib/server/shopping-rule-marks.ts`.
- Catalog barcode/GTIN resolution for recall alerts (internal catalog only, not retailer SKUs): `lib/shopping/recall-match.ts`, `lib/server/recall-alerts.ts`.

### What is missing
- **Retailer partner adapters & catalog matching:** Zero retailer API integrations (no Instacart Developer Platform, no Kroger Product API, no Walmart/Target/retailer connectors), no retailer SKU/UPC mapping table, no pack-size matching, no match confidence/precision telemetry.
- **Uncovered lines & rule-checked substitution handoff:** No handoff payload builder distinguishing matched SKUs vs uncovered lines, and no substitution re-check against current D4 food rules on handoff return.
- **Channel & availability proof:** No pickup/delivery channel model, fulfillment window/availability lookup, or store-branch mapping from OSM `place_id` to retailer store IDs.
- **Return flow & non-receipt guard:** No deep-link/outbound handoff session tracker, return-flow handler, or persisted state ensuring opening a retailer link never creates an order receipt or mutates pantry/cart state.
- **Live price/coverage evidence gate:** No pilot-market fixed-basket coverage report, quote freshness SLA, or licensing/attribution review.

---

## 3. Path 04c — JADOS In-App Checkout

### Plan release condition
> **04c JADOS checkout:** Review final products, substitutions, slot, address and full payable amount
> inside JADOS.
> **Independent release condition:** Partner rights and sandbox proof for payment, fulfillment,
> cancellations, changes, support and refunds. Reconfirm changed terms or totals.
> **Gate 04c:** A9 order and refund, plus cross-user isolation gate (`tests/rls/cross-user.test.ts`).

### What exists
- **Partial online-only sync boundary:**
  - `ENTITIES` and `OP_ENTITIES` (`lib/sync/types.ts:18-25`) and `SyncOpSchema` (`lib/sync/types.ts:63-74`) exclude all checkout, order, mandate, redemption, and shopping entities.
  - `lib/shopping/**` and `lib/shopping-client.ts` never import `lib/sync/outbox.ts`.
  - `enqueue()` rejects `create`/`update` ops for non-synced entities via `encodeKey()` (`lib/sync/outbox.ts:55-64`, `lib/sync/keys.ts:30-37`), and `enqueueWithRow()` rejects all four kinds (`lib/sync/idb.ts:361-372`).
- **Idempotency pattern precedent:** Request-ID idempotency with fingerprint conflict checks exists on shopping mutations (`lib/shopping/repository.ts:29-31,93-116,244-277`, `lib/server/price-book.ts:93-124`) and care purchases (`lib/server/backup-tables.ts:74`).

### What is missing
- **Outbox delete/restore bypass (JD-004, S1):** `assertKeyMatchesPayload` (`lib/sync/outbox.ts:55-64`) returns early for `kind: "delete"` and `kind: "restore"` without checking `op.entity` against `OP_ENTITIES`, allowing non-synced entities (`"checkout"`, `"order"`, `"mandate"`, `"redemption"`) into IndexedDB `OUTBOX_STORE` and onto the wire during `drainOutbox`.
- **Offline "Not sent" commerce UX & state-check retry:** No commerce client wrapper that refuses offline taps with `"Not sent"` and reconciles current server state before any retry.
- **Order & checkout persistence:** No `orders`, `checkout_attempts`, `order_items`, `order_callbacks`, or `refunds` tables, migrations, RLS policies, or cross-user denial tests (`tests/rls/cross-user.test.ts`).
- **Pre-submission persistence & reconciliation:** No stable order key persisted before provider submission, no provider status reconciliation for ambiguous network failures (loss before vs after server accept), no webhook/callback deduplication, and no audit trail through cancellations/changes/returns/refunds.
- **Review & reconfirmation flow:** No checkout review UI for final products, substitutions (rechecked under D4), delivery/pickup slot, address, taxes/fees/tips, full payable total, or mandatory reconfirmation on price/term drift.
- **Existing-order & receipt deduplication:** No existing-order subtraction in `aggregateShopping` (`lib/shopping/aggregate.ts:76-224`) and no receipt-after-order deduplication (`PriceBookQuote.source` declares `"receipt"` in `lib/shopping/pricing.ts:30`, but no receipt ingestion or order-matching pipeline exists).
- **Payment & partner sandbox proof:** No payment rail, merchant-of-record setup, support/refund workflow, or sandbox verification.

---

## 4. Path 04d — Automatic Essentials (Authorized Replenishment)

### Plan release condition
> **04d Automatic essentials:** Opt into named products at a chosen store and frequency.
> **Independent release condition:** Mandate specifies quantities, maximum unit and order totals
> including fees, rolling budget, expiration, lead notice, skip and instant revocation. Pause on
> uncertainty, changed terms, expired data or unapproved substitutions.
> **Gate 04d:** A9 mandate and cancellation, plus cross-user isolation gate (`tests/rls/cross-user.test.ts`).

### What exists
- **Monthly dated purchase-window math (non-transactional only):**
  - `periodWindows` and `replenishmentByWindow` (`lib/shopping/planner.ts:81-94,161-193`) split a 1–31 day meal plan into weekly `shopping_purchase_windows` rows (`lib/shopping/types.ts:86-98`). These are static shopping checklist windows, **not** recurring purchase mandates or automated orders.
- **Pantry confirmation & photo draft boundary:**
  - Confirm-first pantry photo drafts (`lib/server/pantry-photo.ts:62-175`) strip EXIF/image metadata (`lib/media/strip-metadata.ts`) and never write pantry stock without user confirmation.
- **Online-only sync exclusion (partial — see JD-004 above):** `"mandate"` / `"mandates"` are not in `ENTITIES` or `OP_ENTITIES` (`lib/sync/types.ts:18-25`).

### What is missing
- **Mandate data model & server authority:** No `replenishment_mandates`, `mandate_runs`, or `automation_permissions` schema, API routes, RLS policies, or cross-user/household-isolation guards (guaranteeing no inherited permissions from another household member).
- **Mandate guardrails:** No named-product/store/frequency contract specifying quantities, max unit price, max order total (including taxes/fees), rolling budget cap, expiration date, pre-order lead notice, one-tap skip, or instant online revocation.
- **Fail-closed pause triggers:** No automated check pausing replenishment on uncertain pantry stock, changed prices/terms, stale/expired quote data, unapproved substitutions, or a provider that cannot reconcile unknown outcomes.
- **Offline status & revocation route:** No cached display of last known mandate status when offline with an explicit online-only revocation route, and no separation between stopping future scheduled runs vs canceling/handling an already-submitted order.
- **Operator kill-switch & audit trail:** No independent operator halt for automated orders and no mandate execution/revocation ledger.
