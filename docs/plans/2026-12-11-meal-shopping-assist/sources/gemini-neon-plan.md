# Meal Shopping Assist — Product Plan

> Raw output from Gemini 4 Neon (`agy`, model `gemini-4-neon-high`), 2026-12-11, read-only run in this repo. Kept as a source; the merged plan in `../README.md` and the area files win where they differ. Its "~2 weeks" Phase 1 was split in two, and its unsourced savings percentages were dropped.

> **Scope & constraints:** Read-only planning proposal for High Frequency Meal Companion (HF). Respects the HF design contract ([DESIGN.md](DESIGN.md): `#FFFFFF`/`#000000` grounds, basalt hero surfaces, `#141A19` ink primary actions, `#B5562F` clay accent, `#1C716E`/`#3DB8B4` teal protein/links, Archivo/Inter, WCAG 2.2 AA, ≥44 px targets, no green/purple, no emoji icons, no nested vertical scrollers), deterministic fail-closed allergy/Avoid policy ([docs/specs/phase-18-open-world-foods.md](docs/specs/phase-18-open-world-foods.md)), unknown-stays-unknown pricing/package rules, private-by-default RLS ([supabase/migrations/20260911000500_rls.sql](supabase/migrations/20260911000500_rls.sql)), no cross-account numeric defaults, and neutral, non-scolding framing.

### Interpretation of "Sections"
**Chosen reading: Store sections / aisles (primary), paired with modular Shopping Assist navigation sections (secondary).**
- **Why primary = store sections/aisles:** [lib/foods/aisle.ts](lib/foods/aisle.ts) already groups list lines into 7 hardcoded aisles (`produce`, `protein`, `dairy_eggs`, `grains`, `pantry`, `drinks`, `other`) rendered in fixed order by [components/ShoppingList.tsx](components/ShoppingList.tsx). Real grocery trips fail on fixed 7-bucket lists: frozen, bakery, deli, spices/condiments, and household items collapse into `pantry`/`other`, store walk orders differ by retailer (e.g., Trader Joe's vs. Costco vs. Kroger), and shoppers often split a weekly shop across 2–3 stores. Making sections customizable, store-aware, and trip-splittable directly improves in-store speed.
- **Why secondary = UI sections:** [components/ShoppingView.tsx](components/ShoppingView.tsx) currently stacks 8+ inline blocks vertically (`BuildListSlot`, `SavedListSwitcher`, `ShoppingList`, weekly windows, `PickList`, `More options`, `ShoppingPreview`, `Have already`, price note). As budgeting, store-splits, and recipes grow, clean top-level view sections inside Foods › Shopping (e.g., **List · Plan · Pantry · Budget**) keep the 390 px screen scannable without violating [DESIGN.md](DESIGN.md) scroll ownership (one page scroller, no nested scroll boxes).

---

## 1. What Already Exists

### A. Sections
| Capability | File(s) | State |
|---|---|---|
| 7 fixed store aisles + grouping helper (`AISLES`, `aisleOf`, `groupByAisle`) | [lib/foods/aisle.ts](lib/foods/aisle.ts) | Shipped (client-only, fixed order, no user/store overrides, no frozen/bakery/deli) |
| Aisle-grouped shopping list, progress bar, "In cart" disclosure, text share | [components/ShoppingList.tsx](components/ShoppingList.tsx), [components/ShoppingRow.tsx](components/ShoppingRow.tsx) | Shipped (pilot-gated via `RECIPE_PLANNING_USER_IDS`) |
| Shopping root + stacked view (list, pick list, planner disclosure, pantry disclosure) | [components/ShoppingRoot.tsx](components/ShoppingRoot.tsx), [components/ShoppingView.tsx](components/ShoppingView.tsx) | Shipped (single vertical stack; `More options` and `Have already` use `Disclosure`) |
| Saved multi-list switcher (named, dated lists; rename/delete with undo) | [components/shopping/SavedListSwitcher.tsx](components/shopping/SavedListSwitcher.tsx), [components/shopping/SavedListsSheet.tsx](components/shopping/SavedListsSheet.tsx), [supabase/migrations/20270107090200_shopping_period_titles.sql](supabase/migrations/20270107090200_shopping_period_titles.sql) | Shipped |
| Monthly weekly purchase windows | [components/ShoppingPurchaseWindowCard.tsx](components/ShoppingPurchaseWindowCard.tsx), [lib/shopping/planner.ts](lib/shopping/planner.ts) | Shipped |
| Today screen shopping summary nudge | [components/today/ShoppingTodayCard.tsx](components/today/ShoppingTodayCard.tsx) | Shipped |
| Coach `add_to_shopping_list` action with Undo | [lib/coach/actions/add-to-shopping-list.ts](lib/coach/actions/add-to-shopping-list.ts), [lib/coach/apply-shopping.ts](lib/coach/apply-shopping.ts) | Shipped (F-159) |
| Food recall GTIN-14 matcher | [lib/shopping/recall-match.ts](lib/shopping/recall-match.ts), [docs/research/2026-10-17-food-recall-alerts.md](docs/research/2026-10-17-food-recall-alerts.md) | Pure matcher shipped; DB table, cron, and UI alert card not built |

### B. Budgeting
| Capability | File(s) | State |
|---|---|---|
| Period budget schema (`budget_amount`, `currency`, `locale`) | [supabase/migrations/20261127090000_recipe_catalog_shopping.sql](supabase/migrations/20261127090000_recipe_catalog_shopping.sql), [lib/shopping/types.ts](lib/shopping/types.ts) | Shipped in DB & contracts |
| `PriceQuote`, `packageCount`, `packageBuyGrams`, `estimatedCheckoutAmount`, `budgetMet`, `unknownReasons` | [lib/shopping/aggregate.ts](lib/shopping/aggregate.ts) | Pure math shipped; no caller passes real `prices` yet |
| Guided build flow: `Budget → Ingredients → Meals → Stores → Save` | [lib/shopping/build-flow.ts](lib/shopping/build-flow.ts), [components/shopping/build/StepBudget.tsx](components/shopping/build/StepBudget.tsx) | Shipped; budget UI explicitly displays *"Prices aren't available yet."* |
| OpenStreetMap nearby store geocode + map picker (up to 5 stores, local-only) | [lib/shopping/places-client.ts](lib/shopping/places-client.ts), [components/shopping/build/StepStores.tsx](components/shopping/build/StepStores.tsx), [components/shopping/StoreMap.tsx](components/shopping/StoreMap.tsx) | Shipped; picked store names live in `localStorage` only, not attached to lines or prices |
| Pantry stock deduction & fridge/pantry photo capture (confirm-first) | [lib/shopping/focus.ts](lib/shopping/focus.ts), [lib/shopping/pantry-photo-client.ts](lib/shopping/pantry-photo-client.ts), [components/PantryPhotoCapture.tsx](components/PantryPhotoCapture.tsx), [supabase/migrations/20261226090000_pantry_photo_source.sql](supabase/migrations/20261226090000_pantry_photo_source.sql) | Shipped (reduces buy need and drives shopping-focus ranking, W11/W12) |
| Real price ingestion, user price entry, receipt capture, spend history | — | Not built (`ShoppingView.tsx:225`: *"Store prices aren't available yet."*) |

### C. Incredible Meal Recipes
| Capability | File(s) | State |
|---|---|---|
| 24 original authored pilot recipes (`original-pilot-v1`, USDA SR Legacy macros, `kitchenTested: false`) | [lib/recipe-catalog/pilot.ts](lib/recipe-catalog/pilot.ts), [docs/recipes/pilot-source-rights.md](docs/recipes/pilot-source-rights.md), [docs/recipes/pilot-release.md](docs/recipes/pilot-release.md) | Shipped (pilot-gated; 64-recipe search cap in catalog search) |
| Recipe Hub widget (quick chips, swipeable catalog carousel, AI ask/photo composer, Build my own) | [components/recipes-hub/RecipeHub.tsx](components/recipes-hub/RecipeHub.tsx), [components/recipes-hub/RecipeCarousel.tsx](components/recipes-hub/RecipeCarousel.tsx), [components/RecipeSheet.tsx](components/RecipeSheet.tsx) | Shipped |
| Deterministic eligibility, portion scaling to slot macros, accepted-plan & eaten snapshots (C4/C5) | [lib/recipes/eligibility.ts](lib/recipes/eligibility.ts), [lib/recipes/adapt.ts](lib/recipes/adapt.ts), [supabase/migrations/20261128090000_recipe_plan_accept.sql](supabase/migrations/20261128090000_recipe_plan_accept.sql) through `20261202090000` | Shipped |
| Coach `compose_meal` and `suggest_options` with policy swap & Save-as-recipe | [lib/coach/compose.ts](lib/coach/compose.ts), [lib/coach/suggest.ts](lib/coach/suggest.ts), [components/CoachComposedCard.tsx](components/CoachComposedCard.tsx) | Shipped (F-129, F-137) |
| Shopping Focus ("use my shopping list") plate ranking | [lib/shopping/focus.ts](lib/shopping/focus.ts), [components/ShoppingFocusToggle.tsx](components/ShoppingFocusToggle.tsx), [supabase/migrations/20261227090000_shopping_focus.sql](supabase/migrations/20261227090000_shopping_focus.sql) | Shipped |
| Open-world `pref-2` taste profile & cuisine packs | [docs/specs/phase-18-open-world-foods.md](docs/specs/phase-18-open-world-foods.md), [lib/meals/preference.ts](lib/meals/preference.ts) | Shipped (W7/W8/W13); `planner.ts` has an optional `taste?: TasteValues` hook |
| Cooking mode (step timers/prep checklist), URL/photo recipe import, batch-prep schedules, cost-per-serving badges | — | Not built |

### D. Social Sharing App (Best Meals for Cheapest Prices)
| Capability | File(s) | State |
|---|---|---|
| Plain-text list share (Web Share API + clipboard fallback) | [components/ShoppingList.tsx](components/ShoppingList.tsx) (`listAsText`) | Shipped (1-way OS share only) |
| Plain-text weekly summary share | [components/ShareButton.tsx](components/ShareButton.tsx), [lib/summary.ts](lib/summary.ts) | Shipped (1-way OS share only) |
| Policy history: "Social features" explicitly listed under **Rejected** | [docs/features.md](docs/features.md#L312) | **Policy blocker** (rejected during single-user era; needs written owner reversal ruling) |
| Public handles/profiles, social feed, meal-deal posts, remix/clone to list, upvotes/saves, moderation | — | Not built (all user tables are strict `auth.uid()` RLS) |

### E. Posting Weight Loss Accolades
| Capability | File(s) | State |
|---|---|---|
| Morning weigh-in & Apple Health / Shortcuts ingest (`body_mass`) | [components/BodyWeightHero.tsx](components/BodyWeightHero.tsx), [components/coach/attachments/WeighInField.tsx](components/coach/attachments/WeighInField.tsx), [app/api/health/ingest/route.ts](app/api/health/ingest/route.ts) | Shipped (F-032, F-079, F-082) |
| Smoothed weight trend + adaptive TDEE estimator (`burn_in` / `held` / `estimating`, 20-day EMA / exp-3 trend, gated display) | [components/WeightTrend.tsx](components/WeightTrend.tsx), [lib/expenditure.ts](lib/expenditure.ts) | Shipped (F-084–F-091) |
| Rate-based goal schema (`lose_fat`, `recomp`, `maintain`, `gain_muscle` + weekly rate) | [supabase/migrations/20261029090000_rate_goals.sql](supabase/migrations/20261029090000_rate_goals.sql), [supabase/migrations/20270104100000_target_profiles_goal_rate_check.sql](supabase/migrations/20270104100000_target_profiles_goal_rate_check.sql) | Shipped |
| Non-guilt weekly trends & plain insights (Today Overview › Your week) | [docs/features.md](docs/features.md#L317-L325) | Shipped |
| Policy history: "Streaks-as-guilt mechanics" explicitly **Rejected** | [docs/features.md](docs/features.md#L313) | Active guardrail (must shape accolades into non-guilt milestones) |
| Milestone detection, safe-rate validation, shareable accolade cards, community accolade posts | — | Not built |

---

## 2. Feature Plans by Area

### Area 1: Sections (Store Aisles + Shopping Assist Structure)

1. **Expanded 12-Section Store Taxonomy**
   - **Description:** Expand `AISLES` from 7 to 12 practical grocery departments (`Produce`, `Meat & Seafood`, `Dairy & Eggs`, `Bakery & Bread`, `Frozen`, `Grains & Pasta`, `Canned & Dry Pantry`, `Oils, Spices & Condiments`, `Snacks & Nuts`, `Drinks`, `Supplements`, `Other`).
   - **Why it matters:** Frozen vegetables, bakery items, and spices currently dump into `Pantry` or `Other`, forcing backtracking in the store.
   - **Value / Size:** H / S
   - **Dependencies:** None.
   - **Uses existing:** Extends [lib/foods/aisle.ts](lib/foods/aisle.ts) (`CATEGORY_AISLE`, `FOOD_DB` mapping, `groupByAisle`) and automatically updates [components/ShoppingList.tsx](components/ShoppingList.tsx) and `EatsView`.

2. **Per-Store Custom Section Walk Order**
   - **Description:** Let users reorder sections once per saved store (e.g., "Trader Joe's", "Costco") so the list matches how they physically walk that store.
   - **Why it matters:** Every chain places produce, dairy, and meat in a different sequence; matching store flow cuts shop time.
   - **Value / Size:** H / M
   - **Dependencies:** Persisted user stores (server-backed upgrade of `localStorage` picks in [components/shopping/build/StepStores.tsx](components/shopping/build/StepStores.tsx)).
   - **Uses existing:** Replaces the fixed `AISLES` order in `groupByAisle` ([lib/foods/aisle.ts](lib/foods/aisle.ts)) with an optional per-store sort vector.

3. **Line-Level Section Override (Remembered per Account)**
   - **Description:** Allow moving any misclassified item (especially manual lines) to another section and remembering that override for the normalized food name.
   - **Why it matters:** Manual lines like "rotisserie chicken" or "chili crisp" often miss `FOOD_DB` name matching and land in `Other`.
   - **Value / Size:** H / S
   - **Dependencies:** New account-scoped `user_aisle_overrides` table (RLS) or `shopping_lines.section_override` column.
   - **Uses existing:** Hooks directly into `aisleOf` ([lib/foods/aisle.ts](lib/foods/aisle.ts)) as rule 0 before bundled DB lookup; uses normalized name keys from [lib/foods/normalize.ts](lib/foods/normalize.ts).

4. **Multi-Store Split Sections ("Shop by Store" Toggle)**
   - **Description:** Toggle the list between **By Aisle** (single trip) and **By Store → Aisle** (assigning lines to picked stores like Costco for bulk protein, local grocer for produce).
   - **Why it matters:** Budget-conscious shoppers routinely split protein/pantry staples and fresh produce across two stores.
   - **Value / Size:** H / M
   - **Dependencies:** Persisted user stores + optional `store_id` on `shopping_lines`.
   - **Uses existing:** Promotes `PlaceStore` picks from [components/shopping/build/StepStores.tsx](components/shopping/build/StepStores.tsx) into first-class grouping headers above `groupByAisle`.

5. **Shopping Assist Sub-Sections (List · Plan · Pantry · Budget)**
   - **Description:** Replace the long vertical stack in [components/ShoppingView.tsx](components/ShoppingView.tsx) with a clean segmented sub-bar inside Foods › Shopping so each job has focus on a 390 px screen.
   - **Why it matters:** Adding prices, store splits, and receipt capture to the current single-column stack will bury `Have already` and `More options` pages below the fold.
   - **Value / Size:** H / M
   - **Dependencies:** None.
   - **Uses existing:** Reuses [components/Segmented.tsx](components/Segmented.tsx) (same control as [components/FoodsTabs.tsx](components/FoodsTabs.tsx)) and partitions existing `ShoppingList`, `BuildListSlot`/`ShoppingControls`, `PantryPhotoCapture` + pantry list, and the new Budget panel.

6. **Collapsible Section Progress Chips + "Jump to Section"**
   - **Description:** Show a horizontal pill strip of active sections (`Produce 4 · Protein 2 · Dairy 3`) at the top of the list that scrolls smoothly to each aisle and collapses completed aisles automatically.
   - **Why it matters:** Eliminates scrolling past 15 produce items to check whether you need eggs.
   - **Value / Size:** M / S
   - **Dependencies:** None.
   - **Uses existing:** Follows [DESIGN.md](DESIGN.md) horizontal chip-row rule (`overflow-x-auto overscroll-x-contain`) and [components/ui/Disclosure.tsx](components/ui/Disclosure.tsx) motion springs.

7. **In-Store "Cart Mode" (Focus View)**
   - **Description:** One-tap mode on the List section that hides planning controls, raises row tap targets, keeps the screen awake (`WakeLock` where supported), and shows live remaining items + known running cart total.
   - **Why it matters:** Shoppers in an aisle have one hand on a cart; they need high-contrast checkboxes and zero accidental edits.
   - **Value / Size:** H / S
   - **Dependencies:** None (running cart total uses Budget features when present; shows count only when prices are unknown).
   - **Uses existing:** Wraps [components/ShoppingList.tsx](components/ShoppingList.tsx) optimistic tick queue (`inFlight` / `sendQueued`) without altering sync logic.

8. **Open-Recall Safety Banner Inside List & Pantry Sections**
   - **Description:** Surface exact GTIN-14 FDA recall notices inside the relevant Shopping or Pantry section with recall reason, classification, and FDA link (never medical advice; never firing on brand+name guesses).
   - **Why it matters:** Turns the already-researched recall matcher into tangible food safety protection.
   - **Value / Size:** M / M
   - **Dependencies:** Shared `food_recalls` table + daily openFDA cron (`docs/research/2026-10-17-food-recall-alerts.md`).
   - **Uses existing:** Wires [lib/shopping/recall-match.ts](lib/shopping/recall-match.ts) and [lib/search/gtin.ts](lib/search/gtin.ts) into [components/ShoppingView.tsx](components/ShoppingView.tsx) and [components/today/ShoppingTodayCard.tsx](components/today/ShoppingTodayCard.tsx).

---

### Area 2: Budgeting

1. **Quick In-Aisle Line Price & Package Size Entry (Personal Price Book)**
   - **Description:** Let users tap any line to enter the actual shelf price and package weight/count (`$4.99 / 16 oz`) at a store; save it to an account-scoped price book keyed by `IngredientIdentity` + store + currency.
   - **Why it matters:** Immediately activates real budgeting globally without waiting on store API partnerships, while honoring *"unknown stays unknown"*.
   - **Value / Size:** H / M
   - **Dependencies:** New `user_price_quotes` table (RLS, `user_id`, `identity`, `gtin14`, `store_id`, `package_grams`, `amount`, `currency`, `observed_at`, `source = 'manual' | 'receipt'`).
   - **Uses existing:** Feeds `PriceQuote[]` and `PackageOption[]` directly into `aggregateShopping` ([lib/shopping/aggregate.ts](lib/shopping/aggregate.ts)), replacing the dead placeholder in [components/ShoppingView.tsx](components/ShoppingView.tsx#L225).

2. **Honest Budget Meter with Coverage Split (Known vs. Unknown)**
   - **Description:** Display a matte-black hero budget summary (`CardFrame tone="ink"`) showing `Budget`, `Known total (11 of 14 items priced)`, `Unpriced items (3)`, and `In cart so far` — never summing unpriced lines as `$0` and never claiming "Under budget" unless `budgetMet === true`.
   - **Why it matters:** Gives transparent checkout confidence without fabricating estimates.
   - **Value / Size:** H / S
   - **Dependencies:** Feature 2.1 (or any `PriceQuote` source).
   - **Uses existing:** Reads `price.estimatedCheckoutAmount`, `price.pricedLines`, `price.requiredLines`, `price.budgetMet`, and `price.unknownReasons` straight from [lib/shopping/aggregate.ts](lib/shopping/aggregate.ts) and `formatMoney` in [lib/shopping/labels.ts](lib/shopping/labels.ts).

3. **Receipt Photo Capture → Auto-Populate Prices & Actual Spend**
   - **Description:** Snap a grocery receipt after checkout; Gemini Vision extracts store, date, line items, package sizes (when printed), and prices into a confirm-first draft that updates the user's price book and records actual period spend.
   - **Why it matters:** Zero-friction price book maintenance — two shops later, 80%+ of a user's staples have accurate local prices.
   - **Value / Size:** H / L
   - **Dependencies:** Feature 2.1 (`user_price_quotes`), `shopping_receipts` table, receipt-extraction prompt + eval fixture.
   - **Uses existing:** Reuses the exact media + confirm-first pipeline from [lib/shopping/pantry-photo-client.ts](lib/shopping/pantry-photo-client.ts), [lib/media/resize.ts](lib/media/resize.ts) (EXIF stripped), `PhotoPrivacyNotice`, and [app/api/jobs/media-sweep/route.ts](app/api/jobs/media-sweep/route.ts) (24 h deletion).

4. **Unit-Price & Protein-per-Dollar Calculator (`$/100 g` and `$/100 g protein`)**
   - **Description:** Compute and display standardized unit cost and **cost per 30 g protein** on shopping lines, catalog foods, and recipes whenever price + nutrition + package size are all known (`—` when any input is missing).
   - **Why it matters:** Directly connects HF's protein-first nutrition model with grocery affordability (e.g., comparing chicken thighs vs. salmon vs. lentils).
   - **Value / Size:** H / S
   - **Dependencies:** Feature 2.1 or store API prices.
   - **Uses existing:** Combines `PriceQuote.amount / packageGrams` with verified catalog/FoodDB protein-per-100g ([lib/food-db.ts](lib/food-db.ts), `catalog_food_nutrients`).

5. **Budget-Aware Meal Planner & Cheaper Safe Swaps**
   - **Description:** When a shopping period has `budgetAmount` and priced candidates, add a cost-fit term in `lib/shopping/planner.ts` (strictly *after* deterministic D4 admission and protein-floor sizing) and offer one-tap **"Cheaper swap"** suggestions on expensive ingredients or recipes (e.g., frozen broccoli for fresh crowns, bone-in thighs for tenderloin) — showing only policy-`allowed` swaps.
   - **Why it matters:** Makes the existing `Budget` step in [components/shopping/build/StepBudget.tsx](components/shopping/build/StepBudget.tsx) actually shape the planned meals instead of sitting inert on the draft.
   - **Value / Size:** H / L
   - **Dependencies:** Feature 2.1 + recipe cost rollup (Feature 3.1).
   - **Uses existing:** Extends candidate scoring in [lib/shopping/planner.ts](lib/shopping/planner.ts), `StepBudget`, and `StepMeals` ([lib/shopping/build-flow.ts](lib/shopping/build-flow.ts)); respects D4 safety boundary (`evaluatePolicy` before ranking).

6. **Store Price Comparison Across Picked Local Stores**
   - **Description:** Compare known basket totals across the user's picked stores (from `StepStores`), highlighting which store is cheapest overall and how much a 2-store split saves — clearly marking how many items have quotes at each store.
   - **Why it matters:** Turns the OSM store map from a cosmetic step into measurable weekly savings.
   - **Value / Size:** H / M
   - **Dependencies:** Store API prices (Section 3) and/or multi-store user price book (Feature 2.1).
   - **Uses existing:** Builds on [lib/shopping/places-client.ts](lib/shopping/places-client.ts) and [components/shopping/StoreMap.tsx](components/shopping/StoreMap.tsx).

7. **Pantry-Savings & Waste-Avoided Readout**
   - **Description:** Show the dollar value of confirmed pantry stock already deducted from the current shopping list (when priced) plus an expiring-soon prompt for pantry items approaching the 14-day window.
   - **Why it matters:** Reinforces using what is already in the fridge (D7 `ShoppingFocusToggle`), which is the single fastest way to cut grocery spend.
   - **Value / Size:** M / S
   - **Dependencies:** Feature 2.1.
   - **Uses existing:** Uses `confirmedStockGrams` from [lib/shopping/aggregate.ts](lib/shopping/aggregate.ts) and the 14-day `PANTRY_BOX_DAYS` logic in [lib/shopping/focus.ts](lib/shopping/focus.ts).

8. **Weekly & Monthly Grocery Spend History**
   - **Description:** Track planned budget vs. confirmed actual spend across past `shopping_periods` (via receipt totals or manual checkout total entry) with a clean `TrendBars` chart and neutral copy ("Average $112/week across 4 logged shops").
   - **Why it matters:** Helps households tune realistic budgets without scolding when a bulk-stock week runs higher.
   - **Value / Size:** M / M
   - **Dependencies:** Feature 2.1 or checkout total column on `shopping_periods`.
   - **Uses existing:** Reuses `TrendBars` chart patterns (F-150) and `shopping_periods` history (`listShoppingPeriods`).

---

### Area 3: Incredible Meal Recipes

1. **Per-Serving Cost & Macro Efficiency Badges on Recipe Cards**
   - **Description:** Show `~$3.40/serving` (only when 100% of required ingredients have local/user quotes, else `Price unknown` or `Partial: 4/5 priced`) alongside existing kcal, protein, and `Fits today` tags.
   - **Why it matters:** Lets shoppers spot high-protein, low-cost winners immediately while browsing.
   - **Value / Size:** H / S
   - **Dependencies:** Budgeting Feature 2.1 (`PriceQuote` store).
   - **Uses existing:** Extends [components/recipes-hub/RecipeCarousel.tsx](components/recipes-hub/RecipeCarousel.tsx), [components/RecipeDetails.tsx](components/RecipeDetails.tsx), and `aggregateShopping` mass math.

2. **Expand Verified Original Catalog Beyond 24 Pilot Recipes (Budget, High-Protein, 15-Min, No-Cook, Global Cuisines)**
   - **Description:** Grow `original-pilot-v1` to 150–300 authored, kitchen-reviewed recipes mapped to Phase 18's 12 cuisines and Floor Day (≤15 min) / no-cook / high-protein-budget tags, removing the 64-recipe search cap in favor of paginated/filtered server search.
   - **Why it matters:** 24 un-tested pilot recipes ([docs/recipes/pilot-source-rights.md](docs/recipes/pilot-source-rights.md)) repeat within a single week; a real meal-prep product needs deep variety across dietary restrictions.
   - **Value / Size:** H / L
   - **Dependencies:** Content authoring & kitchen-test QA pipeline; server pagination replacing the 64-recipe cap ([docs/features.md](docs/features.md#L355)).
   - **Uses existing:** Uses the immutable revisioned catalog schema (`20261127090000_recipe_catalog_shopping.sql`), `seed-recipe-catalog.ts` preflight/write workflow, and `lib/recipe-catalog/cuisine.ts`.

3. **"Cook With What's In My Pantry / On My List" Recipe Ranking**
   - **Description:** Add a one-tap filter/sort in `RecipeHub` showing recipes sorted by **% of ingredients already in `shopping_pantry` or current `shopping_lines`**, with a clear `Missing 1 item` tag and one-tap "Add missing to list".
   - **Why it matters:** Eliminates food waste and turns pantry photos (W12) directly into tonight's dinner.
   - **Value / Size:** H / M
   - **Dependencies:** None (all source data already exists).
   - **Uses existing:** Wires `focusKeysFrom` ([lib/shopping/focus.ts](lib/shopping/focus.ts)), `listPantry`, and `addManualShoppingLine` into [components/recipes-hub/RecipeHub.tsx](components/recipes-hub/RecipeHub.tsx) and [lib/server/recipe-candidates.ts](lib/server/recipe-candidates.ts).

4. **One-Tap Ingredient Swaps Inside Any Recipe (Policy-Safe)**
   - **Description:** Inside `RecipeDetails`, tap any ingredient to swap it (e.g., quinoa → white rice, salmon → chicken thighs, spinach → zucchini) using only `allowed` substitutes from the account's rules and recalculating macros, purchase grams, and cost live.
   - **Why it matters:** Lets users adapt great recipes to what's on sale or on hand without breaking their macro target or allergy policy.
   - **Value / Size:** H / M
   - **Dependencies:** Substitute edges from Phase 18 D8 (`sub(f, g)`).
   - **Uses existing:** Uses `evaluatePolicy` (D4), Phase 18 substitute graph ([docs/specs/phase-18-open-world-foods.md](docs/specs/phase-18-open-world-foods.md#L427-L456)), and `lib/recipes/adapt.ts` portion math.

5. **Interactive Step-by-Step Cook Mode (Timers, Scaling, Ingredient Check-Off)**
   - **Description:** Full-screen distraction-free cooking view with large tap targets, scaled ingredient quantities matching the accepted serving fraction (not just base recipe yield), tappable inline step timers, and screen wake-lock.
   - **Why it matters:** Reading unscaled base text while cooking a 1.35× scaled macro-fitted meal leads to math errors in the kitchen.
   - **Value / Size:** H / M
   - **Dependencies:** Structured timer metadata on recipe steps (or deterministic regex extraction like `heat` in [lib/shopping/planner.ts](lib/shopping/planner.ts#L79)).
   - **Uses existing:** Reads `accepted_recipe_selections` (`servingFraction`) and `RecipeDetails` steps ([components/RecipeDetails.tsx](components/RecipeDetails.tsx)).

6. **URL / Photo / Text Personal Recipe Importer (Private, Grounded & Policy-Checked)**
   - **Description:** Paste a recipe URL, type a family recipe, or snap a cookbook page; extract ingredients and steps via Gemini, ground every ingredient to the USDA/catalog DB with a confirm-first draft, run `evaluatePolicy`, and save as a **private user recipe** (never republished to the shared catalog, protecting third-party copyright).
   - **Why it matters:** Users already have favorite cheap meals outside HF; importing them unlocks shopping aggregation and macro tracking.
   - **Value / Size:** H / L
   - **Dependencies:** URL fetch sanitizer (SSRF-safe, strips non-recipe markup, respects `robots.txt` / stores structured personal copy only) + eval gate (F-070 style).
   - **Uses existing:** Reuses [lib/ai/capture.ts](lib/ai/capture.ts), [lib/search/thresholds.ts](lib/search/thresholds.ts), [lib/recipes-client.ts](lib/recipes-client.ts), and `RecipeSheet`.

7. **Batch-Prep Planner & Shared-Ingredient Optimizer**
   - **Description:** Plan 2–3 core recipes for the week that intentionally share overlapping perishables (e.g., one bunch of cilantro, one bag of spinach, one family pack of chicken) and output a Sunday 45-minute prep timeline with safe 3-day fridge/freezer storage guidance.
   - **Why it matters:** Shared-ingredient planning eliminates half-used produce rot and slashes weekly cost by 20–35%.
   - **Value / Size:** H / M
   - **Dependencies:** None (batching and 3-day storage windows already exist in `planner.ts`!).
   - **Uses existing:** Extends `batchId` and `reuseLimitDays: 3` in [lib/shopping/planner.ts](lib/shopping/planner.ts) and [lib/shopping/aggregate.ts](lib/shopping/aggregate.ts#L72-L98) with an explicit shared-ingredient overlap bonus.

8. **Wire `pref-2` Taste Profile Into Recipe Search & Shopping Planner**
   - **Description:** Connect the account's Phase 18 `TasteValues` to `PlannerInput.taste` and recipe search ranking so recipes rank toward what the user actually eats and enjoys.
   - **Why it matters:** [lib/shopping/planner.ts](lib/shopping/planner.ts#L50-L54) already declares `taste?: TasteValues` with the comment *"Absent (no caller wires this up yet)"* — wiring it delivers immediate personalization for low cost.
   - **Value / Size:** M / S
   - **Dependencies:** Open-world account snapshot (`GET /api/foods/eligible?v=2`).
   - **Uses existing:** Connects [lib/meals/preference.ts](lib/meals/preference.ts) (`recipeTastePoints`) to `app/api/shopping/preview` and `lib/server/recipe-candidates.ts`.

9. **Dietary & Macro Filter Chips + Search Facets in Recipe Hub**
   - **Description:** Add instant client/server filter pills (`Under $4/serv`, `≥35 g protein`, `≤15 min`, `No cook`, `Batch-friendly`, `Cuisine`) above `RecipeCarousel`.
   - **Why it matters:** Once the catalog exceeds 24 items, horizontal swiping without filters breaks down.
   - **Value / Size:** M / S
   - **Dependencies:** Feature 3.1 (for price chip) and Feature 3.2 (catalog breadth).
   - **Uses existing:** Uses [components/ui/Chip.tsx](components/ui/Chip.tsx) and [components/CuisineChips.tsx](components/CuisineChips.tsx).

---

### Area 4: Social Sharing App (Best Meals for Cheapest Prices)

> **Policy prerequisite:** [docs/features.md](docs/features.md#L312) lists *"Social features — rejected as a non-goal for a single-user app."* Moving forward requires an explicit dated decision doc reversing this for multi-user HF while keeping the core app 100% usable with Social turned off.

1. **Opt-In Public Handle & Minimal Community Profile**
   - **Description:** Separate `community_profiles` table (`handle`, `display_name`, optional coarse `metro_area` / `country_code`, `bio`) decoupled from `user_settings`, body logs, and dietary rules; completely private/absent until the user explicitly opts in.
   - **Why it matters:** Preserves strict private-by-default RLS — no private health or account table is ever exposed to cross-user queries.
   - **Value / Size:** H / M
   - **Dependencies:** Owner decision reversing single-user social exclusion; age gate (18+).
   - **Uses existing:** Mirrors Supabase Auth `auth.uid()` RLS pattern ([supabase/migrations/20260911000500_rls.sql](supabase/migrations/20260911000500_rls.sql)) with a strictly isolated public read view.

2. **Structured "Budget Meal Post" Card (Photo + Grounded Recipe + Verified Cost Breakdown)**
   - **Description:** Share a meal or weekly haul with a stripped photo, grounded ingredient list, servings, macros, **cost per serving**, store chain + coarse metro/state (never home address), and optional receipt-verified badge.
   - **Why it matters:** Unlike generic social feeds (Instagram/TikTok) full of fake "$2 meal" clickbait, HF posts carry grounded USDA/catalog macros and real itemized unit prices.
   - **Value / Size:** H / L
   - **Dependencies:** Features 2.1 (prices), 4.1 (public profiles), media moderation pipeline.
   - **Uses existing:** Reuses [lib/media/resize.ts](lib/media/resize.ts) (EXIF stripped), `user_recipes` immutable nutrient snapshots (F-063), and `PriceQuote` provenance.

3. **Viewer-Safe Feed Filtering (Personal Allergy & Avoid Overlay on Every Post)**
   - **Description:** Every shared meal post runs through the **viewer's own deterministic `evaluatePolicy`** before display: blocked/unverified ingredients get a clear `RuleMark` badge, and a one-tap toggle hides posts incompatible with the viewer's allergies/Avoid list.
   - **Why it matters:** Enforces HF's non-negotiable safety invariant across user-generated content — a peanut-allergic user never accidentally imports an unsafe community meal.
   - **Value / Size:** H / M
   - **Dependencies:** Feature 4.2.
   - **Uses existing:** Runs [lib/policy/constraints.ts](lib/policy/constraints.ts) and renders [components/ui/RuleMark.tsx](components/ui/RuleMark.tsx); never uses Jev on safety decisions.

4. **One-Tap "Remix & Add to My Shopping List" (Auto-Scaled to Viewer's Macros)**
   - **Description:** Tap any safe community meal to scale its portions to *your* daily/slot targets (`lib/recipes/adapt.ts`), substitute any Avoided ingredient, and add the missing items straight to your active shopping list.
   - **Why it matters:** Closes the loop from inspiration → personalized nutrition → real grocery cart in two taps, while guaranteeing no author's calorie/macro numbers ever become another user's defaults.
   - **Value / Size:** H / M
   - **Dependencies:** Features 4.2, 4.3, and 3.4 (swaps).
   - **Uses existing:** Reuses `suggestedServingFraction` ([lib/recipes/adapt.ts](lib/recipes/adapt.ts)), `PutInMeal`, and `addManualShoppingLine` / shopping preview.

5. **Best Value Feed Sorts & Filters (`Cheapest/Serving`, `Best Protein/$`, `Near My Metro`, `Under $30/Week Hauls`)**
   - **Description:** Curated discovery tabs ranked by verified cost-per-serving, protein-per-dollar, store chain (e.g., Aldi, Trader Joe's, Costco, Kroger), and prep time — with unverified/partial price posts clearly segregated from receipt-verified posts.
   - **Why it matters:** Directly answers the owner's core hook: *"sharing the best meals for the cheapest prices."*
   - **Value / Size:** H / M
   - **Dependencies:** Feature 4.2.
   - **Uses existing:** Reuses [components/recipes-hub/SuggestionCarousel.tsx](components/recipes-hub/SuggestionCarousel.tsx) / `CardFrame` layout and [DESIGN.md](DESIGN.md) `.kcal` / tabular numeral styling.

6. **Receipt-Verified Price Badge & Crowd Price Confirmation ("Seen at this price")**
   - **Description:** Posts backed by a scanned receipt (image kept private and deleted after extraction, never published) earn a `Receipt-checked` tag; other local shoppers can tap `Confirmed price` or `Price changed` to keep deal accuracy honest.
   - **Why it matters:** Prevents clickbait pricing and feeds high-trust crowd price observations back into Area 2 (Budgeting).
   - **Value / Size:** H / M
   - **Dependencies:** Features 2.3 (receipt extraction) and 4.2.
   - **Uses existing:** Uses the 24 h media-deletion pattern ([app/api/jobs/media-sweep/route.ts](app/api/jobs/media-sweep/route.ts)) so raw receipts (which can reveal payment digits or store location) never persist publicly.

7. **Weekly Haul Blueprints (Shareable Multi-Day Budget Plans)**
   - **Description:** Share an entire 5–7 day shopping list + meal plan as a single "Haul Blueprint" (`$62 at Aldi · 14 meals · 140 g protein/day avg`) that others can preview against their own pantry and rules before importing.
   - **Why it matters:** Weekly meal-prep hauls are the highest-engagement format in budget nutrition communities.
   - **Value / Size:** H / M
   - **Dependencies:** Features 4.2, 4.3, 4.4.
   - **Uses existing:** Serializes a stripped, privacy-safe snapshot of `ShoppingPeriod` + `choices` + `lines` into the existing [components/ShoppingPreview.tsx](components/ShoppingPreview.tsx) review screen for the importer.

8. **Low-Noise Reactions, Saves & Structured Tips (No Toxic Comment Free-for-All in MVP)**
   - **Description:** Support `Save`, `Made it`, `Helpful` reactions and structured short tips (`Substitution tip`, `Store tip`, `Prep tip`) before opening full free-text comment threads; include one-tap Report and Block on every post.
   - **Why it matters:** Cuts moderation burden and harassment risk while keeping community utility high.
   - **Value / Size:** M / S
   - **Dependencies:** Feature 4.1 + moderation tables (Section 4).
   - **Uses existing:** Follows [DESIGN.md](DESIGN.md) button/chip confirmation states (no success toasts, inline state transitions).

---

### Area 5: Posting Weight Loss Accolades

> **Policy & safety prerequisite:** Honors [docs/features.md](docs/features.md#L313) (*no streaks-as-guilt*) and enforces strict eating-disorder, privacy, and minor safeguards (detailed in Section 4).

1. **Trend-Verified Milestone Engine (Private First)**
   - **Description:** Detect meaningful milestones from the **smoothed weight trend** (not single-day water dips) — e.g., `First 5 lb / 2.5 kg trend milestone`, `5% / 10% toward goal`, `4 weeks steady at maintenance`, `30 days hitting protein target`, `4 weeks on grocery budget` — private on `/body` until the user opts to share.
   - **Why it matters:** Grounding accolades in the adaptive trend prevents celebrating dehydration swings and respects the `burn_in` gate (F-091).
   - **Value / Size:** H / M
   - **Dependencies:** None (reads existing expenditure/health/shopping data).
   - **Uses existing:** Reads `WeightTrend` / [lib/expenditure.ts](lib/expenditure.ts) (`shouldMountWeightTrend`, EMA/exp-3 trend), rate goals (`20261029090000_rate_goals.sql`), and non-guilt weekly summary stats ([lib/summary.ts](lib/summary.ts)).

2. **Safe-Pace & Non-Weight Accolade Eligibility Guard**
   - **Description:** Deterministically block weight-loss accolade generation/posting when average loss rate exceeds safe bounds (e.g., >1.0–1.5% body weight/week sustained), when calorie targets sit at or below hard floors with aggressive deficit, or when BMI is at/below a healthy floor (18.5); always allow **maintenance, strength/training consistency, protein, and budget accolades**.
   - **Why it matters:** Prevents the app from ever rewarding crash dieting or disordered restriction.
   - **Value / Size:** H (Safety-critical) / S
   - **Dependencies:** Feature 5.1.
   - **Uses existing:** Uses `target_profiles` floors (F-014, F-090) and `daily_health` / `expenditure` trend slope ([lib/expenditure.ts](lib/expenditure.ts)).

3. **Customizable Shareable Accolade Card (HF Design System)**
   - **Description:** Generate a crisp, matte-black (`CardFrame tone="ink"`) or white HF card showing the milestone headline, optional trend sparkline (axis-free by default so raw body weight stays hidden), time span, and optionally linked "Meals that got me here" — shareable to the HF community feed *or* via OS share sheet.
   - **Why it matters:** Lets users celebrate progress proudly without being forced to expose raw scale numbers or before/after body photos.
   - **Value / Size:** H / M
   - **Dependencies:** Features 5.1, 5.2.
   - **Uses existing:** Extends [components/BodyWeightHero.tsx](components/BodyWeightHero.tsx) visual pattern, [components/Sparkline.tsx](components/Sparkline.tsx), and [components/ShareButton.tsx](components/ShareButton.tsx) (`navigator.share` + clipboard/image export).

4. **"Meals That Powered This Milestone" Link**
   - **Description:** Let an accolade poster attach 1–3 of their top budget meals or recipes eaten during that milestone window (using D5 eaten-frequency history, filtered through user confirmation) so viewers get actionable food ideas, not just a scale number.
   - **Why it matters:** Connects Area 5 directly back to Meal Shopping Assist's core value: sustainable, affordable eating habits.
   - **Value / Size:** H / S
   - **Dependencies:** Features 4.2 and 5.3.
   - **Uses existing:** Reads D5 `H_f` eaten-often history ([lib/server/taste-history.ts](lib/server/taste-history.ts)) and links to the user's published budget meal posts.

5. **Neutral, Cumulative Consistency Milestones (Anti-Guilt Design)**
   - **Description:** Celebrate cumulative milestones (`25 days logged`, `50 home-cooked meals`, `10 shopping lists completed`, `12 weeks maintaining`) that **never reset to zero** after a missed day or Floor Day.
   - **Why it matters:** Directly enforces the rejected streaks-as-guilt rule ([docs/features.md](docs/features.md#L313)) while still giving users rewarding moments to share.
   - **Value / Size:** H / S
   - **Dependencies:** Feature 5.1.
   - **Uses existing:** Uses existing `daily_totals`, `plan_days`, and `shopping_periods` counts.

6. **Per-Post Privacy Scrub & Audience Control**
   - **Description:** Before any accolade posts, show a mandatory 3-toggle preview (`Show relative change only [default]`, `Hide raw weight [default ON]`, `Audience: Private / Followers / Community`) with zero health conditions, calories, or body-fat numbers included.
   - **Why it matters:** Eliminates accidental oversharing of sensitive health metrics.
   - **Value / Size:** H / S
   - **Dependencies:** Features 4.1 and 5.3.
   - **Uses existing:** Mirrors HF's confirm-first pattern (F-073, W12 `PantryPhotoCapture`).

7. **Viewer Feed Control ("Hide Weight & Body Milestones")**
   - **Description:** One-tap setting (and inline menu option on any accolade card) to hide all weight-loss accolades from a user's community feed while keeping budget meals, recipes, and non-weight milestones visible.
   - **Why it matters:** Users in ED recovery, pregnancy, muscle gain, or purely using HF for grocery budgeting must never have weight-loss posts pushed at them.
   - **Value / Size:** H (Safety-critical) / S
   - **Dependencies:** Feature 4.1.
   - **Uses existing:** Stored on `user_settings` (private, RLS) and applied server-side when querying the feed.

---

## 3. Grocery Price Data Sources

**Non-negotiable product rule:** Every `PriceQuote` carries `{ source, observedAt, store/locale, packageGrams, amount, currency }` ([lib/shopping/aggregate.ts](lib/shopping/aggregate.ts)). Missing or stale prices remain **`unknown`** — never fabricated from national averages.

| Source | Coverage & Freshness | Estimated Cost | Terms / Licence / Legal Risk | Verdict |
|---|---|---|---|---|
| **1. User-entered prices (Personal Price Book)** | 100% global, exact store & package the user buys; fresh on entry, decays after 30–60 days (`stale` badge). | **$0** (existing Supabase storage) | **None.** User owns their private price rows (RLS). | **Ship first (MVP).** Works everywhere immediately, zero vendor dependency. |
| **2. Receipt photo scanning (Gemini Vision)** | Captures 10–40 item prices per shop; works at *any* grocery chain worldwide including Aldi, Trader Joe's, local markets. | **~$0.002–$0.01 / receipt** via existing `callModel` + `ai_calls` spend caps (F-100/F-101). | **Low** if raw receipt images are deleted on commit / within 24 h (F-075) and card last-4 / loyalty IDs are never stored. | **Ship second (v2a).** Highest coverage-to-cost ratio; solves price entry friction. |
| **3. Kroger Product API** (covers Kroger, Ralphs, Fred Meyer, King Soopers, Harris Teeter, Fry's, Smith's, QFC) | Live store-specific regular + promo prices, UPC/GTIN-14, package size, aisle location across ~2,700 U.S. stores. | **Free** developer tier (rate-limited; commercial scale requires partner agreement). | **Medium.** Requires OAuth client credentials, strict attribution, caching TTL limits (no permanent resale/redistribution of raw catalog), U.S.-only. | **Ship third (v2b — first retailer API).** Best official public grocery API; also provides real store aisle metadata! |
| **4. Crowd prices from Social Feed & Opt-In Receipts** | Scales across Aldi, Trader Joe's, Costco, Walmart, and regional chains where APIs don't exist. | **$0** infra beyond aggregation cron. | **Low–Medium.** Must strip PII/store-exact receipts; show median + sample size + date (`Observed 4 days ago · 6 shoppers in Denver`); reject outliers (IQR/MAD filter) and prevent spam manipulation. | **Ship fourth (v2c/v3).** Unlocks price coverage at non-API chains via community network effects. |
| **5. Instacart Developer Platform (IDP)** | Broad U.S./Canada retailer catalog + shoppable cart deep-links (create a shopping list/recipe cart directly on Instacart). | **Free / affiliate rev-share** (partner approval required). | **Medium–High.** IDP focuses on *shoppable links/cart handoff* rather than exposing raw multi-store shelf prices for comparison; Instacart prices also include retailer markups. | **Use in v3 for "Order Cart" handoff**, not as primary in-store price comparison data. |
| **6. Walmart Affiliate / Item API** | Huge U.S. budget staple coverage, UPC-mapped. | Partner/affiliate approval required (Impact / Walmart I/O). | **High friction.** Tight approval gates for small apps, strict caching/display rules, frequent throttling; scraping violates ToS and is **ruled out**. | **Defer to v3+** (apply once MAU justifies partner review). |
| **7. Target / Albertsons / H-E-B / Aldi / Trader Joe's** | No open public pricing APIs. | N/A | **Do not scrape** (CFAA / ToS / IP block risk). | Cover via **User Price Book + Receipt Scan + Crowd Prices**. |
| **8. BLS CPI / USDA ERS Food-at-Home** | Public domain national/regional category averages (e.g., "boneless chicken breast / lb"). | **$0** | **None (public domain).** | **Never use as checkout price** (violates *"unknown stays unknown"*). Optional offline benchmark for sanity-checking outlier crowd quotes only. |

### Recommended Implementation Order
1. **MVP (Weeks 1–2):** Personal Price Book (manual inline entry) + wire `PriceQuote[]` into [lib/shopping/aggregate.ts](lib/shopping/aggregate.ts) + honest Budget Meter.
2. **v2a (Weeks 3–5):** Receipt photo scanning (confirm-first draft, 24 h media delete) to auto-fill the Personal Price Book.
3. **v2b (Weeks 5–7):** Kroger Product API integration (server-side proxy, store-matched from OSM/Kroger location lookup, short TTL cache, GTIN-14 matched).
4. **v3 (Weeks 8+):** Opt-in anonymized Crowd Price aggregation (from receipt-checked social posts & confirmations, minimum `n ≥ 3` observations per metro/chain before display) + Instacart Developer Platform cart handoff.

---

## 4. Social & Weight-Loss Safety Architecture

### 4.1 Privacy & Data Boundaries (Private by Default)
- **Strict table isolation:** Existing account tables (`daily_health`, `health_samples`, `target_profiles`, `constraint_profiles`, `user_food_prefs`, `log_entries`, `gut_log`, `shopping_periods`, `user_settings`) keep their current `auth.uid()` RLS policies untouched. Social content lives in separate opt-in tables (`community_profiles`, `community_posts`, `community_reactions`, `community_reports`, `community_blocks`).
- **Never shared by default (hard server-side strip list):**
  - Raw body weight, starting weight, goal weight, body-fat %, height, age/birth year, sex.
  - Health conditions (`constraint_profiles.conditions`), allergen list, Avoid list, gut check-ins (`gut_log`).
  - Calorie/macro targets or daily intake logs.
  - Exact GPS coordinates, street addresses, ZIP+4, or raw receipt images (store location rounds to `chain + metro/city` only; photos pass through [lib/media/resize.ts](lib/media/resize.ts) to strip EXIF).
- **Explicit per-post consent:** Publishing requires an explicit review sheet showing the exact public payload. Deleting a post or opting out of Social hard-deletes/tombstones public visibility immediately; account deletion (`20261231230000_delete_account.sql`) cascades to all community rows.

### 4.2 Eating-Disorder Safeguards for Weight-Loss Accolades
1. **Opt-in twice:** Social is off by default; Weight Accolades are a separate opt-in toggle; every accolade requires manual publish confirmation.
2. **Trend-gated & rate-capped:**
   - No weight accolade generates while the expenditure estimator is in `burn_in` (<21 days / <12 weigh-ins, F-086/F-091) or from a single-day scale drop.
   - **Unsafe pace block:** Suppress weight-loss accolade generation and posting if rolling 4-week trend loss exceeds **1.25% body weight/week** (or >2.5 lb/week), or if active targets are clamped at hard floors with extreme deficit. Show neutral private copy (no scolding) and never offer a public post button.
   - **Underweight / low-BMI floor:** Never generate or permit weight-loss accolades when current trend BMI ≤ 18.5 (computed privately on the server; never displayed publicly).
3. **No before/after body photos in MVP/v2:** Accolade cards are typographic + sparkline + optional **food/meal photos** only. Excluding body comparison selfies removes the #1 trigger for body-checking, thinspo, and minor photo risk.
4. **Broadened non-weight accolades (equal billing):** Maintenance stability (`4 weeks steady`), protein consistency (`30 days meeting protein goal`), cooking/prep milestones (`20 home-cooked meals`), and budget wins (`4 weeks on grocery budget`) receive identical card prominence and never reset to zero on a missed day (honoring the anti-guilt rule in [docs/features.md](docs/features.md#L313)).
5. **Viewer protection:** One-tap *"Hide weight & body milestones"* setting removes all weight accolades from a viewer's feed; any reported ED/pro-ana content is immediately hidden for the reporter and auto-quarantined at a low threshold (e.g., 2 independent reports).
6. **Help resources:** If a user attempts to post extreme-restriction content or reports self-harm/ED content, surface a neutral, non-preachy support link (e.g., NEDA / 988 / local equivalent) without lecturing.

### 4.3 Minors & Age Gating
- **Strict 18+ gate for Social & Weight Accolades:** Compute age on the server from the account's `birth_year` (already collected in onboarding) plus an explicit 18+ attestation before creating a `community_profile`.
- Accounts under 18 (or with missing birth year) have **zero access** to public posting, community feeds, and weight-loss accolades (the core private meal/shopping planner still works).
- No targeted behavioral ads, no DMs in MVP/v2 (eliminates grooming vectors).

### 4.4 Moderation, Allergen Honesty & Reporting
- **Pre-publish automated checks:**
  - Text classifier (regex + Jev/model safety pass, server-only) blocking hate speech, harassment, pro-ED terms, medical/cure claims, and PII (phone numbers, addresses, emails).
  - Image moderation (vision safety check on uploaded meal photos before public listing; reject non-food/NSFW/body-checking photos on meal posts).
  - **Allergen/nutrition honesty:** Community meal posts cannot claim "allergen-free" or "gluten-free" badges by free text — safety verdicts are **always computed fresh for each viewer** by deterministic `evaluatePolicy` from the grounded ingredients, and unverified ingredients render amber `Not verified` (`RuleMark`).
- **User reporting & blocking:**
  - Report reasons: `Unsafe weight/eating content`, `Misleading allergen or nutrition claim`, `Fake or spam price`, `Harassment or inappropriate photo`, `Copyright/stolen recipe`.
  - Blocking a user immediately hides all their posts and prevents them from viewing/interacting with the blocker's posts.
  - Admin moderation queue (service-role isolated, audit-logged): `approve`, `remove_with_reason`, `shadow_limit`, `suspend_social` (never locks a user out of their private nutrition/shopping data unless legally required).

---

## 5. Phased Roadmap

### Phase 1 — MVP (~2 Weeks): Smart Sections + Personal Budgeting + Pantry-First Recipes
**Goal:** Make the existing Shopping Assist immediately useful in a real grocery store with real (user-entered) prices and smarter sections — zero social risk, zero new third-party API contracts.

| Track | Scope |
|---|---|
| **Sections** | Expand [lib/foods/aisle.ts](lib/foods/aisle.ts) to 12 store sections; add `user_aisle_overrides` (RLS); add segmented sub-bar (`List · Plan · Pantry · Budget`) in [components/ShoppingView.tsx](components/ShoppingView.tsx); add section jump chips + in-store Cart Mode. |
| **Budgeting** | Add `user_price_quotes` table (RLS) + inline shelf-price & package-size editor on [components/ShoppingLineCard.tsx](components/ShoppingLineCard.tsx) / [components/ShoppingRow.tsx](components/ShoppingRow.tsx); wire saved quotes into `aggregateShopping` ([lib/shopping/aggregate.ts](lib/shopping/aggregate.ts)); build honest Budget Meter (`Known total` / `N unpriced` / `budgetMet`) + `$/30 g protein` badge. |
| **Recipes** | Show per-serving cost on [components/recipes-hub/RecipeCarousel.tsx](components/recipes-hub/RecipeCarousel.tsx) (only when all required ingredients are priced, else `Price unknown`); add **"Use my pantry"** sort in `RecipeHub`; wire `TasteValues` into `PlannerInput.taste` ([lib/shopping/planner.ts](lib/shopping/planner.ts)). |
| **Rollout** | Apply 2 new migrations on Mac first; widen `RECIPE_PLANNING_USER_IDS` from QA allowlist to beta cohort. |

**Measurable Done Check (Phase 1):**
- Cross-user RLS integration test proves `user_price_quotes` and `user_aisle_overrides` deny cross-account read/write (`tests/rls/cross-user.test.ts`).
- Unit + UI tests prove: an unpriced line leaves `estimatedCheckoutAmount === null` and `budgetMet === null`; pricing all required lines computes exact `packageCount * amount` and flips `budgetMet` accurately.
- All 12 sections classify ≥95% of `FOOD_DB` (460 items) out of `other`; 390 px visual + WCAG AA contrast (`tests/design/contrast.test.ts`, `inline-style.test.ts`, `scrollbars.test.ts`) and `pnpm test && pnpm lint && pnpm build` pass green.
- Beta smoke: a user builds a 7-day list with a $90 budget, prices items in-store, checks them off in Cart Mode, and sees live budget progress across reload.

---

### Phase 2 — v2 (~4–6 Weeks): Receipt Scanning, Kroger API, Deep Recipes & Private Accolades
**Goal:** Eliminate manual price entry, make budgets drive meal planning, grow the recipe library into a standout cooking tool, and ship **private** milestone accolades (shareable via OS share sheet) before opening a community feed.

| Track | Scope |
|---|---|
| **Sections** | Persist user stores (`user_stores`, RLS) from `StepStores`; custom per-store section walk order; **By Store → Aisle** split view; ship openFDA recall table + daily cron + in-list recall alert card ([lib/shopping/recall-match.ts](lib/shopping/recall-match.ts)). |
| **Budgeting** | Receipt photo capture (Gemini Vision confirm-first draft → populates `user_price_quotes` + period actual spend, 24 h image deletion); Kroger Product API integration (GTIN-14 + store-matched live prices & aisle hints); budget-aware scoring + policy-safe **"Cheaper swap"** in [lib/shopping/planner.ts](lib/shopping/planner.ts); weekly spend history chart. |
| **Recipes** | Expand verified original catalog to 100+ recipes (budget, high-protein, ≤15 min, no-cook, 12 cuisines) with paginated server search; interactive Cook Mode with scaled quantities & timers; one-tap policy-safe ingredient swaps; private URL/photo recipe importer; shared-ingredient batch-prep optimizer. |
| **Accolades (Private + OS Share)** | Trend-verified milestone engine + safe-pace / low-BMI / non-guilt guardrails; customizable HF Accolade Card (with raw weight hidden by default) shareable via [components/ShareButton.tsx](components/ShareButton.tsx) (no in-app public feed yet). |

**Measurable Done Check (Phase 2):**
- Receipt capture eval (≥20 real/synthetic receipts) achieves ≥90% line-item + price extraction accuracy with zero raw images retained past 24 h (`media-sweep` verified).
- Kroger API proxy stays within rate/cache limits and degrades cleanly to `unknown` on timeout/503 without breaking list rendering.
- 500-profile randomized safety test confirms budget-aware planner and recipe swaps admit **0** blocked or unverified foods.
- Accolade safety unit suite verifies **0** weight-loss accolades emitted during `burn_in`, at BMI ≤ 18.5, or when loss pace exceeds 1.25%/week; maintenance, protein, and budget milestones emit cleanly.

---

### Phase 3 — v3 (~6–10 Weeks): Community Budget-Meal Feed, Crowd Prices & Opt-In Public Accolades
**Goal:** Launch the opt-in social layer ("best meals for cheapest prices" + safe community accolades) behind `SOCIAL_FEED_ENABLED` after legal/moderation/safety sign-off.

| Track | Scope |
|---|---|
| **Social Platform** | Opt-in 18+ `community_profiles`; structured Budget Meal Posts & Weekly Haul Blueprints; viewer-personalized `evaluatePolicy` + `RuleMark` overlay on every post; one-tap **"Remix & Add to My List"** (scaled to viewer's targets); `Cheapest/Serving` & `Best Protein/$` feeds; `Save / Made it / Helpful` + structured tips; Report, Block, automated text/image moderation, admin review queue. |
| **Crowd Pricing & Cart Handoff** | Aggregate receipt-checked post prices & local confirmations (`n ≥ 3` per metro/chain, 30-day decay, outlier filtering) into optional community `PriceQuote` layer clearly labeled `Community median (N shoppers)`; Instacart Developer Platform shoppable-cart handoff. |
| **Public Accolades** | Opt-in posting of verified Accolade Cards (linked to *"Meals that got me here"*) into the community feed; mandatory 3-toggle privacy scrub; viewer *"Hide weight & body milestones"* feed filter. |

**Measurable Done Check (Phase 3):**
- Security & privacy audit proves zero leakage of private tables (`daily_health`, `constraint_profiles`, `target_profiles`, `gut_log`, raw receipts) through any public feed or profile endpoint.
- Adversarial test suite verifies: minors (<18) cannot create a public profile or view/post weight accolades; viewer with peanut allergy sees `blocked` badge and cannot auto-import a peanut post without safe substitution; 2 independent reports auto-hide a post within 1 second.
- Community launch gate: ≥20 seeded/beta receipt-verified budget meal posts across ≥3 metros, moderation SLA runbook tested end-to-end, and opt-out returns the app to 100% private single-account UX.

---

## 6. Top 10 Risks & Open Product Questions

### Top 10 Risks
1. **Allergen/Avoid liability on user-generated recipes & social posts** — *High.* Free-text ingredients or crowd tags could mislead an allergic user. **Mitigation:** Never trust poster dietary claims; ground every ingredient and evaluate deterministically via viewer's `evaluatePolicy` with fail-closed `Not verified` marks.
2. **Eating-disorder harm or negative press from weight-loss accolades** — *High.* Publicly celebrating rapid or underweight loss harms vulnerable users and invites app-store rejection. **Mitigation:** Trend-only gating, hard safe-rate & BMI floors, no body before/after photos, equal billing for maintenance/protein/budget milestones, 18+ gate, and viewer hide toggle.
3. **Price inaccuracy & staleness eroding user trust** — *High.* Grocery prices swing weekly and vary by zip code. **Mitigation:** Never fabricate missing prices; show store, date, and source (`Your price · 6d ago`, `Kroger · today`, `Community median · 5 shoppers`); mark quotes >30 days as stale and require confirmation.
4. **Retailer API terms / access denial (Walmart, Target, Instacart)** — *Medium–High.* Retailers restrict scraping and price-comparison use of affiliate APIs. **Mitigation:** Build Personal Price Book + Receipt Scanning first so the product works globally with zero retailer API dependency; add official APIs (Kroger, IDP) additively.
5. **PII & health-data leakage in receipts, photos, or social profiles** — *High.* Receipts can show payment digits, store addresses, or pharmacy/OTC items; fridge photos can show medicines. **Mitigation:** Keep raw receipts private and delete within 24 h (F-075), strip EXIF client-side (`lib/media/resize.ts`), store only food line items, and isolate `community_*` tables from all health/RLS tables.
6. **Scope creep / UX bloat on 390 px phone screens** — *Medium.* Jamming sections, budgets, stores, recipes, social, and accolades into the existing 5-destination dock (`Today · Coach · Body · Foods · Settings`) will crowd the UI. **Mitigation:** Keep Shopping structured with sub-sections; decide explicitly whether Social is a new opt-in dock destination or lives under Foods/Discover.
7. **Recipe copyright infringement via URL/photo import or social sharing** — *Medium.* Republishing third-party blog/cookbook prose violates copyright (already guarded in [docs/recipes/pilot-source-rights.md](docs/recipes/pilot-source-rights.md)). **Mitigation:** Imported recipes are strictly private (`user_recipes`) and cannot be published to the social feed unless user-authored with original method text.
8. **Moderation cost & spam/fake deals on the social feed** — *Medium.* Unmoderated feeds quickly fill with fake "$1 meal" spam or off-topic posts. **Mitigation:** Gate MVP social to structured meal cards (no free-form text posts or DMs), require grounded ingredients, prioritize receipt-checked posts, and auto-quarantine on reports.
9. **AI cost spikes from receipt scanning & recipe import** — *Medium.* Vision calls per receipt add up at scale. **Mitigation:** Route through `lib/ai/adapter.ts` with existing `ai_calls` ledger and per-user daily spend caps (F-100, F-101), client-side image downscaling (≤1600 px), and OCR/barcode fast paths where available.
10. **Pilot flag & migration sequencing debt** — *Medium.* Shopping/recipes remain behind `RECIPE_PLANNING_USER_IDS` ([docs/recipes/pilot-release.md](docs/recipes/pilot-release.md)) and new migrations require Mac-side apply before deploy. **Mitigation:** Ship Phase 1–3 behind explicit per-capability flags (`RECIPE_PLANNING_USER_IDS`, `RECEIPT_SCAN_ENABLED`, `SOCIAL_FEED_ENABLED`, `ACCOLADES_ENABLED`) and keep every migration backward-compatible.

### Open Product Questions for the Owner

1. **Social Policy Reversal & Navigation Home:** [docs/features.md](docs/features.md#L312) currently marks social features as Rejected. Where should the opt-in Budget Meals & Accolades feed live once approved?
   - **(Recommended)** Add an opt-in **Community** tab/sub-surface inside Foods (or toggleable 6th/swappable dock item only for opted-in 18+ accounts) so non-social users see zero clutter.
   - Replace one existing dock slot permanently for all accounts.
   - Ship it as a separate standalone route/PWA sharing the same Supabase auth.

2. **Weight-Loss Accolades Visual Format:** Should community accolade posts allow before/after body photos, or stay typographic + trend sparkline + food photos?
   - **(Recommended)** Typographic HF card + axis-free trend sparkline + optional *"Meals that got me here"* food photos only (no body comparison photos).
   - Allow user-uploaded body photos behind an extra blur/opt-in gate and mandatory human moderation queue.
   - Keep accolades completely private (OS share sheet export only, never inside the HF community feed).

3. **Default Display of Weight Numbers on Accolade Cards:** What should an accolade card show by default?
   - **(Recommended)** Relative/milestone framing only (`5% trend milestone`, `12 weeks steady`, `4 weeks on budget`) with raw weight hidden unless the user explicitly toggles it on per post.
   - Show delta in lb/kg (`−10 lb trend`) by default, hiding start/current weight.
   - Show full start → current weight by default.

4. **First External Grocery Price Integration:** After the Personal Price Book (MVP) and Receipt Scanning (v2a), which external partner should be prioritized first?
   - **(Recommended)** **Kroger Product API** first (free dev tier, live store-level prices + UPC + aisle data across ~2,700 U.S. stores), then **Instacart Developer Platform** for cart handoff.
   - **Instacart Developer Platform** first (prioritize 1-tap grocery delivery checkout over in-store price comparison).
   - Skip retailer APIs entirely and rely on Receipt Scanning + Crowd Prices.

5. **Shopping Assist Release Gate (`RECIPE_PLANNING_USER_IDS`):** When should Shopping & Recipes open to all accounts instead of the allowlist?
   - **(Recommended)** Open to all accounts at the end of **Phase 1 (MVP)** once 12 sections, Personal Price Book, and expanded recipe search checks pass CI + QA smoke.
   - Keep allowlist-only until Phase 2 (100+ recipes + receipt scanning) is complete.
   - Open immediately on current `main` before Phase 1 starts.

6. **Social Interactions Scope in v3 Launch:** How much user-to-user interaction should v3 launch with?
   - **(Recommended)** `Save`, `Made it`, `Helpful` reactions + structured short tips (`Substitution / Store / Prep`) — no free-text comments and no DMs at launch.
   - Full free-text comment threads at launch (requires dedicated moderation coverage from day 1).
   - Read-only curated feed (no user submissions, staff/verified creators only) first.

7. **Recipe Catalog Sourcing Strategy for Growth (24 → 200+):** How should HF grow beyond the 24 `original-pilot-v1` recipes?
   - **(Recommended)** Author + kitchen-verify 100–200 original HF budget recipes (clean rights, consistent USDA mapping) AND let users import their own recipes privately.
   - License a third-party commercial recipe dataset (adds recurring licensing cost and ingredient-mapping QA).
   - Rely primarily on community-submitted recipes promoted into the catalog after review.

---

## 7. Proposed Folder Layout Inside `docs/`

Aligned with existing conventions in [docs/plans/](docs/plans/), [docs/specs/](docs/specs/), [docs/decisions/](docs/decisions/), and [docs/research/](docs/research/):

```text
docs/
├── decisions/
│   ├── 2026-12-XX-social-and-accolades-policy.md      # Formal reversal of single-user social rejection + ED/minor guardrails
│   └── 2026-12-XX-grocery-price-provenance.md         # Rules for manual, receipt, API, and crowd price quotes
├── research/
│   ├── 2026-12-XX-grocery-price-apis.md               # Kroger, Instacart, Walmart terms, rate limits, schema mapping
│   └── 2026-12-XX-accolades-ed-safety-review.md       # Clinical/ED-safety thresholds, age-gating, copy review
└── plans/
    └── meal-shopping-assist/
        ├── README.md                                  # Program overview, status tracker, phase gates, links to specs
        ├── 01-sections-and-in-store-ux.md             # 12-aisle taxonomy, custom store order, multi-store split, Cart Mode
        ├── 02-budgeting-and-pricing.md                # Personal price book, Budget Meter, receipt scan, Kroger API, swaps
        ├── 03-recipes-and-cook-mode.md                # Catalog expansion, pantry ranking, cook mode, private importer, batch prep
        ├── 04-social-budget-meals.md                  # Public profiles, meal-deal posts, viewer policy overlay, remix, crowd prices
        ├── 05-weight-and-habit-accolades.md           # Milestone engine, safe-rate/BMI guards, card design, privacy scrub
        ├── 06-moderation-privacy-and-rls.md           # Isolated schema, RLS matrix, reporting/blocking, automated checks, 18+ gate
        └── 07-roadmap-and-eval-gates.md               # MVP/v2/v3 slices, migration order, eval fixtures, release checklists
```
