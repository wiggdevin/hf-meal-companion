# 02 — Budgeting

Goal: a real, honest grocery total. Known prices add up; unknown prices are counted and named, never guessed.

| ID | Feature | What it does | Value | Size | Phase | Source | Builds on |
|---|---|---|---|---|---|---|---|
| B1 | Personal price book | Type the shelf price and package size at check-off (`$4.99 / 16 oz`); kept per food, store and currency | H | M | 1a | N+C | Feeds `PriceQuote[]` into `aggregateShopping`; new `user_price_quotes` (RLS) with `source = manual \| receipt \| api \| crowd` |
| B2 | Honest budget meter | Budget, known total (`11 of 14 priced`), unpriced count, in cart so far. "Under budget" only when `budgetMet === true` | H | S | 1a | N+C | `price.*` fields in `lib/shopping/aggregate.ts`, `formatMoney` in `lib/shopping/labels.ts` |
| B3 | Protein per dollar | Cost per 100 g and per 30 g protein on lines, foods and recipes when price, package and nutrition are all known; `—` otherwise | H | S | 1b | N+C | B1 + `lib/food-db.ts`, `catalog_food_nutrients` |
| B4 | Pantry savings | Dollar value of confirmed stock already taken off the list; prompt for pantry items near the 14-day window | M | S | 1b | N+C | `confirmedStockGrams`, `PANTRY_BOX_DAYS` in `lib/shopping/focus.ts` |
| B5 | Receipt scan | Photo of a receipt → draft lines and prices → user confirms → price book and actual spend. Image deleted within 24 h | H | L | 2 | N+C | Confirm-first pipeline of `pantry-photo-client.ts`, `lib/media/resize.ts`, media sweep job |
| B6 | Budget-aware planner + cheaper swap | Cost term in the planner, applied **after** food-rule admission and protein sizing; one-tap swap to an allowed, known-cheaper food | H | L | 2 | N+C | `lib/shopping/planner.ts`, `StepBudget`, `StepMeals` |
| B7 | Compare picked stores | Known basket total per saved store, with the priced-item count for each | H | M | 2 | N | S6 saved stores, B1/B5 or API prices |
| B8 | Spend history | Planned vs actual per list, week and month, neutral copy | M | M | 2 | N+C | `TrendBars` (F-150), shopping period history |
| B9 | Kroger Product API | Store-level prices and package sizes for Kroger-family stores (US) | H | L | 2 | N+C | Server proxy, short cache, GTIN-14 match; terms to verify (below) |
| B10 | Crowd prices | Median of receipt-checked prices per chain and metro, shown only with n ≥ 3 and a date | M | M | 3 | N | Phase 3 social; outlier filter |
| B11 | Cart handoff | Send the list to Instacart as a shoppable cart | M | M | 3 | N | Instacart Developer Platform; partner approval |

## Price sources, in order

| Order | Source | Coverage | Cost | Risk | Status of facts |
|---|---|---|---|---|---|
| 1 | Typed at check-off (B1) | Any store | None | None | — |
| 2 | Receipt scan (B5) | Any store with a printed receipt | One vision call per receipt, under the existing `ai_calls` caps | Receipts show card digits and store address: keep only food lines, delete the image | — |
| 3 | Kroger Product API (B9) | Kroger-family stores, US only | Free developer tier per Neon | Attribution, cache limits, no redistribution | **To verify** in `docs/research/` before build: tier limits, price and aisle fields, commercial terms |
| 4 | Crowd prices (B10) | Chains with no API | None | Spam and stale prices | Needs Phase 3 |
| 5 | Instacart (B11) | US and Canada | Partner programme | Cart handoff, not shelf-price comparison | **To verify** |
| — | Walmart, Target, Aldi, Trader Joe's | — | — | No open price API; **never scrape** | — |
| — | BLS / USDA averages | National | Free | Never used as a price | Benchmark for outlier checks only |

Every quote carries source, store, date and package. A quote older than 30 days shows as stale.

## Notes

- Neon's estimates of savings ("20–35 %", "80 % of staples priced after two shops") have no source
  and are dropped. Measure them in the beta instead.
- B6 never lets cost override an Avoid, allergen or protein floor. Test: 500 random profiles,
  zero blocked or unverified foods admitted.
