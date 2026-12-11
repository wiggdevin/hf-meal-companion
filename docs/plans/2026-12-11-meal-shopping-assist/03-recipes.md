# 03 — Recipes

Goal: recipes people want to cook, sized to their targets, priced honestly, built from what they have.

| ID | Feature | What it does | Value | Size | Phase | Source | Builds on |
|---|---|---|---|---|---|---|---|
| R1 | Cost per serving | `$3.40 / serving` (cost of the grams eaten) only when every required ingredient is priced; else `Partial: 4 of 5 priced` or `Price unknown`. Shown apart from the whole-package checkout cost | H | S | 1a | N+C | B1, `aggregateShopping` mass maths, `RecipeCarousel`, `RecipeDetails` |
| R2 | Cook from my pantry and list | Rank recipes by the share of ingredients already in the pantry or list; `Missing 1` tag; "Add missing to list". A ranking signal only, never "you have enough": `focusKeysFrom` counts manual lines and pantry rows with no amount (`focus.ts:156–180`) | H | M | 1b | N | `focusKeysFrom` in `lib/shopping/focus.ts`, pantry list, manual line add |
| R3 | Wire the taste profile | Pass the account's taste values into the planner and recipe ranking | M | S | 1b | N | `PlannerInput.taste` (`planner.ts:52`), `lib/meals/preference.ts` |
| R4 | Filter chips | `Under $4 / serving`, `≥ 35 g protein`, `≤ 15 min`, `No cook`, `Batch-friendly`, cuisine | M | S | 1b | N+C | `components/ui/Chip.tsx`, `CuisineChips.tsx` |
| R5 | Cook mode | Full screen, steps one by one, quantities scaled to the accepted serving, tap-to-start timers, screen awake | H | M | 2a | N+C | `recipe_plan_selections` serving fraction, `RecipeDetails` steps |
| R6 | Ingredient swap inside a recipe | Tap an ingredient, pick an allowed substitute; macros, grams and cost update | H | M | 2a | N | Phase 18 substitute edges, `evaluatePolicy`, `lib/recipes/adapt.ts` |
| R7 | Private recipe import | URL, typed text or a cookbook photo → grounded, rule-checked draft → saved to the account's own `recipes`. Never published | H | L | 2c | N+C | `lib/ai/capture.ts`, account `recipes` tables; SSRF-safe fetch |
| R8 | Batch-prep plan | 2–3 recipes that share perishables, a prep timeline and storage days | H | M | 2a | N+C | `batchId`, `reuseLimitDays` in `planner.ts` and `aggregate.ts` |
| R9 | Catalog growth | 24 → 100+ original HF recipes (budget, high-protein, ≤ 15 min, no-cook, 12 cuisines), server pagination replaces the 64 cap | H | L | 2c | N+C | Revisioned catalog, `seed-recipe-catalog.ts`, rights manifest per recipe |
| R10 | Ratings and kitchen-tested badge | "Made it" count and a badge only for recipes a person cooked and checked | M | S | 2c | C | `kitchenTested` flag in the pilot catalog |
| R11 | AI recipe from pantry and budget | The model proposes; the catalog grounds every ingredient; rules filter; the user saves | H | M | 2c | C | Coach `compose_meal` grounding pattern |

## Notes

- Imported recipes stay private: method text from a blog or cookbook is copyrighted
  (`docs/recipes/pilot-source-rights.md`). Only user-authored recipes may be posted in Phase 3.
- R9 is content work as much as code: each recipe needs a rights line and, for the badge, a real cook.
