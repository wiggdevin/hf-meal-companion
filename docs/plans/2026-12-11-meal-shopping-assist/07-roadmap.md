# 07 — Roadmap and done checks

Every phase ships behind a flag and keeps each migration backward-compatible. Migrations are
applied from the Mac before the code that needs them (AGENTS.md, `docs/code-map.md`).

Neon proposed one 2-week MVP with 11 items. That is too much for one builder in 2 weeks, so it is
split into 1a and 1b.

## Phase 1a — shop with real prices (about 2 weeks)

Scope: S1, S2, S3, B1, B2, R1. No social, no accolades, no external API.

Migrations: `user_price_quotes`, `user_aisle_overrides` (both RLS by `user_id`).

Done check:
- RLS tests: another account cannot read or write either new table.
- Unit: an unpriced required line keeps `estimatedCheckoutAmount` and `budgetMet` null; all lines
  priced gives the exact package-count × price total and the right `budgetMet`.
- At least 95 % of the 523 `FOOD_DB` rows fall outside Other.
- `pnpm lint`, `pnpm exec tsc --noEmit`, the targeted vitest specs and CI pass.
- 390 px smoke: build a 7-day list with a budget, price items at check-off in Shop mode, reload,
  see the same known total and unpriced count.

## Phase 1b — tidy and cook from what you have (about 2 weeks)

Scope: S4, S5, B3, B4, R2, R3, R4.

Done check: the Shopping screen shows one sub-section at a time with no nested scroller
(`tests/design/scrollbars.test.ts`); pantry-first sort ranks a recipe with all ingredients in stock
first; protein per dollar shows `—` whenever any input is unknown.

Owner gate after 1b: open Shopping to all accounts (Q5).

## Phase 2 — less typing, better plans, private milestones (about 5 weeks)

Scope: S6–S10, B5–B9, R5–R11, P1, A1–A5.

Done check:
- Receipt eval on at least 20 receipts: at least 90 % of line items and prices extracted; no image
  kept past 24 h (media sweep log).
- Kroger proxy (if Q3 = A) stays inside its limits and falls back to "unknown" on timeout.
- 500 random profiles: budget planner, swaps and AI recipes admit 0 blocked or unverified foods.
- Accolade tests: 0 weight milestones in `burn_in`, at BMI ≤ 18.5, or above the safe pace;
  maintenance, protein and budget milestones still appear.
- Household list (S10): security review passed; two-device tick test passes.

## Phase 3 — community (about 7 weeks, only after the social decision)

Scope: P2–P10, B10, B11, A6–A8. Flag `SOCIAL_FEED_ENABLED`.

Done check:
- Privacy audit: no private table or field in 06's strip list reaches any public endpoint.
- Adversarial tests: an account under 18 cannot make a profile or see weight posts; a viewer with a
  peanut allergy sees a blocked mark and cannot import that post without a safe swap; two
  independent reports hide a post.
- Launch gate: at least 20 receipt-checked beta posts across at least 3 metros; moderation runbook
  tested end to end; turning Social off returns the app to fully private use.

## Flags

`RECIPE_PLANNING_USER_IDS` (exists), `PRICE_BOOK_ENABLED`, `RECEIPT_SCAN_ENABLED`,
`ACCOLADES_ENABLED`, `SOCIAL_FEED_ENABLED`.

## Next step

Turn Phase 1a into a spec (`docs/specs/phase-20-meal-shopping-assist-1a.md`) with `to-spec`, then
tickets with `to-tickets`.
