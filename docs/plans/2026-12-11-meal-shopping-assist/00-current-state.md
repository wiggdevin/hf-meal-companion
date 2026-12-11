# 00 — What already exists

Checked against `main` at `9b5c173` on 2026-12-11. Shopping and recipe workflows are gated per
account by `RECIPE_PLANNING_USER_IDS` (closed by default in production).

## Sections

| Capability | Files | State |
|---|---|---|
| 7 fixed aisles (Produce, Protein, Dairy and eggs, Grains and bread, Pantry, Drinks, Other) and grouping | `lib/foods/aisle.ts` | Shipped. No frozen, bakery, deli or household. No per-user or per-store order |
| Aisle-grouped list, progress, "In cart", plain-text share | `components/ShoppingList.tsx`, `components/ShoppingRow.tsx` | Shipped |
| Shopping screen as one long stack (build slot, saved lists, list, windows, pick list, More options, Have already, price note) | `components/ShoppingRoot.tsx`, `components/ShoppingView.tsx` | Shipped |
| Saved, named, dated lists | `components/shopping/SavedListSwitcher.tsx`, `SavedListsSheet.tsx`, `lib/shopping/saved-lists.ts` | Shipped |
| Weekly purchase windows inside a month | `components/ShoppingPurchaseWindowCard.tsx`, `lib/shopping/planner.ts` | Shipped |
| Coach "add to my shopping list" with Undo | `lib/coach/actions/add-to-shopping-list.ts` (F-159) | Shipped |
| Recall matcher on GTIN-14 only | `lib/shopping/recall-match.ts` | Pure function only. No table, cron or alert UI |

## Budgeting

| Capability | Files | State |
|---|---|---|
| `budgetAmount`, `currency`, `locale` on a shopping period | `lib/shopping/types.ts`, migration `20261127090000_recipe_catalog_shopping.sql` | Shipped |
| `PriceQuote`, package count, checkout total, `budgetMet`, `unknownReasons` | `lib/shopping/aggregate.ts` | Maths shipped. No caller passes real prices |
| Build flow Budget → Foods → Meals → Stores → Save | `lib/shopping/build-flow.ts`, `components/shopping/build/StepBudget.tsx` | Shipped. Copy says "Prices aren't available yet." (`StepBudget.tsx:51`, `ShoppingView.tsx:225`, `ShoppingPreview.tsx:130`) |
| Nearby store search (OpenStreetMap), up to 5 picks, map | `lib/shopping/places-client.ts`, `components/shopping/StoreMap.tsx` | Shipped. Picks are not attached to lines or prices |
| Pantry stock and pantry-from-a-photo (confirm first) | `lib/shopping/focus.ts`, `lib/shopping/pantry-photo-client.ts`, `components/PantryPhotoCapture.tsx` | Shipped |
| Price entry, receipts, spend history | — | Not built |

## Recipes

| Capability | Files | State |
|---|---|---|
| 24 original recipes, USDA SR Legacy macros, not kitchen-tested | `lib/recipe-catalog/pilot.ts`, `docs/recipes/pilot-source-rights.md` | Shipped (pilot). 64-recipe search cap |
| Recipe Hub: chips, carousel, AI ask and photo, Build my own | `components/recipes-hub/*`, `components/RecipeSheet.tsx` | Shipped |
| Eligibility, portion scaling, accepted selections, eaten snapshots | `lib/recipes/adapt.ts`, migrations `20261128…` to `20261202…` | Shipped |
| Account recipes (`recipes`, `recipe_revisions`, `recipe_items`) | `supabase/migrations/20260911000200_user_schema.sql` | Shipped |
| Coach `compose_meal`, `suggest_options`, Save as recipe | `lib/coach/compose.ts`, `lib/coach/suggest.ts` | Shipped |
| Shopping focus ("use my list") | `lib/shopping/focus.ts`, `components/ShoppingFocusToggle.tsx` | Shipped |
| Taste profile hook in the planner | `lib/shopping/planner.ts:52` "no caller wires this up yet" | Hook only |
| Cook mode, recipe import, batch-prep plan, cost per serving | — | Not built |

## Social

| Capability | Files | State |
|---|---|---|
| Plain-text list share and "Share my week" | `components/ShoppingList.tsx`, `components/ShareButton.tsx` (F-037) | Shipped, one-way OS share sheet |
| Social features | `docs/features.md` "Rejected" list | **Rejected** in the single-user era. Needs an owner reversal |
| Profiles, feed, posts, reactions, moderation | — | Not built |

## Accolades

| Capability | Files | State |
|---|---|---|
| Weigh-in, Apple Health ingest | `components/BodyWeightHero.tsx`, `app/api/health/ingest/route.ts` (F-032, F-079) | Shipped |
| Weight trend: engine `exp-3.1.0` (Theil–Sen slope, cycle-aware fit); the trend line mounts only in phase `provisional` or `adaptive` with two stored trend points (exp-2 rows keep the old `burn_in` + 20 weigh-ins rule). No reusable 4-week loss-rate value exists yet | `lib/expenditure.ts`, `lib/expenditure-slope.ts`, `components/WeightTrend.tsx` (F-084, F-091) | Shipped |
| Rate goals (`lose_fat`, `recomp`, `maintain`, `gain_muscle`) | migration `20261029090000_rate_goals.sql` | Shipped |
| Birth year and minor check; rate holds (`pregnancy`, `breastfeeding`, `eating_disorder`, `kidney`, `clinician_diet`) | `isMinorOn` and `RATE_HOLDS` in `lib/profile/rate-eligibility.ts`; `eligibleSettings` in `lib/profile/derive.ts` also checks the minor profile | Shipped (inputs for an 18+ and hold gate) |
| Weekly insights without guilt | Today → "Your week" | Shipped |
| Streaks as guilt | `docs/features.md` "Rejected" | Rejected (still in force) |
| Milestones, safe-pace guard, accolade cards | — | Not built |
