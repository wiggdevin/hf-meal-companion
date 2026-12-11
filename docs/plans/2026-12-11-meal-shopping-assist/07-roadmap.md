# 07 — Roadmap and done checks

Every release ships behind a flag and keeps each migration backward-compatible. Migrations are
applied from the Mac before the code that needs them (AGENTS.md, `docs/code-map.md`). Each release
ships on its own; none waits for a later one.

Neon proposed one 2-week MVP with 11 items. That is too much for one builder, so it is split into
1a and 1b. Sol's audit found the original 5-week Phase 2 (23 features) not credible either, so it is
now three releases (2a, 2b, 2c) plus a separate household release. Durations are estimates for one
builder and get re-checked after 1a ships.

## Phase 1a — shop with real prices (about 2 weeks)

Scope: S1, S2, S3, B1, B2, R1. No social, no accolades, no external API.

Migrations: `user_price_quotes` (with `store_id`), `user_aisle_overrides` (both RLS by `user_id`).

Done check:
- RLS tests: another account cannot read or write either new table.
- Unit, quote pick: same store, newest, not stale (30 days), positive amount, compatible package;
  ties are deterministic.
- Unit, totals: an unpriced plan **or manual** line keeps `estimatedCheckoutAmount` and `budgetMet`
  null and still returns the known subtotal; all lines priced gives the exact package-count × price
  total and the right `budgetMet`; a monthly period prices each weekly purchase window.
- Unit, R1: cost per serving (grams eaten) and whole-package checkout cost are separate numbers.
- At least 95 % of the 523 `FOOD_DB` rows fall outside Other, and a hand-labelled sample of 100
  rows is at least 95 % correct.
- `pnpm lint`, `pnpm exec tsc --noEmit`, the targeted vitest specs and CI pass.
- 390 px smoke: build a 7-day list with a budget, add a manual line, price items at check-off in
  Shop mode, reload, see the same known subtotal and unpriced count.

## Phase 1b — tidy and cook from what you have (about 2 weeks)

Scope: S4, S5, B3, B4, R2, R3, R4.

Done check: the Shopping screen shows one sub-section at a time with no nested scroller
(`tests/design/scrollbars.test.ts`); pantry-first ranking puts a recipe with all ingredients in
stock first, and never says "you have enough" for a pantry row with no amount, a manual line or an
expired confirmation; protein per dollar shows `—` whenever any input is unknown.

Owner gate after 1b: staged rollout of Shopping (Q4).

## Release 2a — stores and cooking (about 3 weeks)

Scope: S6, S7, S8, S9, R5, R6, R8.

Done check: saved stores survive sign-out and a second device; learned walk order is only a
suggestion; recall alerts fire on exact GTIN-14 matches and on no fuzzy match (fixture test); cook
mode scales quantities to the accepted serving; every swap passes D4 admission under the current
rule versions, and a failed rule read offers no swap.

## Release 2b — prices without typing (about 4 weeks)

Scope: B5, B6, B7, B8, B9 (B9 only if Q2 = A and the Kroger terms check passes).

Done check:
- Receipt consent screen at first use; card and loyalty numbers removed before storage (fixture
  receipts); image deleted on commit; abandoned drafts gone within the sweep window (about 48 h
  today); failed extraction leaves no stored image.
- Receipt eval on at least 20 receipts: at least 90 % of line items and prices extracted.
- B6: 500 random profiles admit 0 blocked or unverified foods; changed rules, stale evidence and a
  failed rule read admit nothing; accepted meals and protein targets never drop to save money.
- Spend history reconciles planned vs actual for one closed period (fixture test).
- Kroger proxy (if built) stays inside its limits and falls back to "unknown" on timeout.

## Release 2c — recipes and private milestones (about 4 weeks)

Scope: R7, R9 (first batch of 25 reviewed recipes), R10, R11, P1, A1–A5.

Done check:
- Import: an imported recipe stays private, passes D4 admission, and shows unverified ingredients
  as unverified.
- Catalog batch: each new recipe has grounded ingredients, macros and a review record. 100+ is a
  goal reached in batches, not a release gate.
- Accolade tests: 0 weight milestones for any rate hold, for a minor (birth year or minor profile),
  before the exp-3 trend is `provisional`, at BMI ≤ 18.5, or above either pace cap; maintenance,
  protein and budget milestones still appear.
- P1: the image card is made on the device and leaves only through the OS share sheet; no hosted
  link exists.

## Household release (own release, after private Shopping is stable)

Scope: S10. Needs Q7.

Done check: membership table with invite, accept and revoke; cross-account denial tests for every
new table, view and route (F-048); a revoked member loses access at once; `security-review` passed;
two-device tick test passes.

## Phase 3 — community (about 7 weeks, only after the social decision)

Scope: P2–P10, B10, B11, A6–A8. Flag `SOCIAL_FEED_ENABLED`. Needs Q1 and Q9 answered.

Done check:
- Privacy audit: every public endpoint returns only allowlisted fields; no field in 06's list
  reaches it; an author can withdraw and delete a post.
- Adversarial tests: an account under 18 (birth year or minor profile) cannot make a profile or
  see weight posts, checked on the server for reads and writes; a viewer with a peanut allergy sees
  a blocked mark and cannot import that post without a safe swap; a failed rule read shows posts as
  unverified; two independent reports hide a post.
- Crowd prices show only with at least 3 distinct contributors.
- Launch gate: at least 20 receipt-checked beta posts across at least 3 metros; moderation runbook
  tested end to end with the named owner; turning Social off returns the app to fully private use.

## Flags

`RECIPE_PLANNING_USER_IDS` (exists), `PRICE_BOOK_ENABLED`, `RECEIPT_SCAN_ENABLED`,
`ACCOLADES_ENABLED`, `HOUSEHOLD_LIST_ENABLED`, `SOCIAL_FEED_ENABLED`.

## Next step

Turn Phase 1a into a spec (`docs/specs/phase-20-meal-shopping-assist-1a.md`) with `to-spec`, then
tickets with `to-tickets`. Sol's verdict: 1a is the right start once its price contract and budget
checks are corrected (done above).
