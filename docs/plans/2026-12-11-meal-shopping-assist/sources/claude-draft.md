# Claude's independent draft (written before reading Neon's plan)

Reading of "Sections": store sections — the list grouped and ordered the way a person walks a shop.
Today: 7 fixed aisles (lib/foods/aisle.ts), up to 5 stores (build-flow MAX_STORES), OSM store search.

## Sections
- S1 Finer sections: frozen, bakery, deli, spices/baking, snacks, household (non-food). M value, S size.
- S2 Per-store section order, learned from check-off order (private, per account+store). H, M.
- S3 Drag a line to another section; the move is remembered for that food. M, S.
- S4 Shop mode: one section at a time, 44px+ targets, done sections fold, screen wake lock. H, S.
- S5 Split by store: each line assigned to one picked store; list shows per store. M, M.
- S6 Household share of one list (people field exists): invite link, two-device check-off via existing sync. H, L.

## Budgeting
- B1 Price book: price typed at check-off, kept per food+store+package. H, S. Fills PriceQuote.
- B2 Receipt scan (Gemini vision → lines → user confirms → price book). H, M. Reuses capture pipeline.
- B3 Cost per serving + cost per 30 g protein on every recipe and plan. H, S (once prices exist).
- B4 Budget pacing: week/month bar, spent vs planned, unknowns counted, never guessed. H, S.
- B5 Cheaper swap: same-role, policy-clean food with a known lower price. H, M.
- B6 Pantry-first: plan uses confirmed stock before buying (exists in planner; surface savings). M, S.
- B7 Batch-cook and leftovers plans to cut waste. M, M.
- B8 Store price API (Kroger first) — licence + terms gate. H, L.

## Recipes
- R1 Grow catalog past 24 originals; written in-house or licensed; rights manifest per recipe. H, M.
- R2 Private user recipes + import from URL (store privately; method text stays private). H, M.
- R3 AI recipe from my pantry/budget: LLM proposes, catalog grounds, rules filter, user saves. H, M.
- R4 Cook mode: step by step, timers, wake lock, scale servings. H, S.
- R5 Filters: under $X/serving, ≥ Y g protein, ≤ Z min, no-cook. H, S.
- R6 Ratings and "kitchen tested" badge. M, S.

## Social ("Plates")
- P1 Share a plate/recipe as a link + image card (cost/serving, macros computed by the app). H, M.
- P2 Public feed of shared plates, sorted by protein per dollar / cost per serving, region filter. H, L.
- P3 Remix into my plan: re-checked against MY Avoid/allergens, unknown = Not verified. H, M.
- P4 Reactions + save; comments later (moderation). M, M.
- P5 Verified price badge (receipt-backed). M, M.
- P6 Report, block, hide; 18+ gate; moderation queue (AI pre-screen + human). required.

## Accolades
- A1 Opt-in milestone cards from the EMA trend (lib/expenditure.ts), never one weigh-in. H, S.
- A2 Share card shows % or "first 5 lb", absolute weight never by default. H, S.
- A3 Non-scale milestones: protein-days, plan-followed weeks, cooked-at-home, money saved. H, S.
- A4 Safety: no accolade when trend loss > 1%/week for 2+ weeks or BMI trend < 18.5; maintenance and gain goals count; no countdown framing; resources link. required.

## Key owner decisions
1. Reverse the "Social features — rejected" entry (features.md) now that the app is multi-user?
2. Public feed vs share-by-link only in v1.
3. Price source order: price book + receipts first, Kroger API later?
4. Age gate 18+.
