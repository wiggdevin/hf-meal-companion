# Phase 20 (1b): Shop, plan and cook from what you have

Date: 2026-12-11. Revision 1. Owner: Devin.
Status: spec for the build on `feat/phase-1b-shopping`. Base: `main` at 25aff77 (Phase 1a, #316).
Plan: `docs/plans/2026-12-11-meal-shopping-assist/` (07-roadmap Phase 1b: S4, S5, B3, B4, R2, R3, R4).

```mermaid
flowchart LR
  Seg[List · Plan · Pantry · Budget] --> L[List: aisle chips S5]
  Seg --> P[Plan: build + Cook from what you have R2]
  Seg --> N[Pantry: stock + savings + near-expiry B4]
  Seg --> B[Budget: meter + value table B3]
  F[Recipe filter chips R4] --> API[GET /api/recipes]
  T[Taste values R3] --> API
  T --> Plan[planShoppingPeriod]
```

## Problem Statement

After Phase 1a the Shopping screen is one long scroll: the list, the plan builder, the pantry and
the price meter sit one under another. A person in a store scrolls past the planner to reach the
list; a person planning scrolls past the list to reach the builder. A long list has no way to jump
to a section. The price book knows what a food costs, but the app never says which food gives
the most protein for the money. Stock the person already confirmed is taken off the list, but the
app never says what that saved, and a pantry confirmation quietly stops counting after 14 days
with no prompt. The recipe search ranks by name match and rules, never by what is already in the
pantry or on the list, and it has no quick filters for time, protein or cost. The taste model
(`pref-2`) ranks plates on Today but not recipes or the shopping planner.

## Solution

1. **One sub-section at a time (S4).** A segmented bar, List · Plan · Pantry · Budget, sits under
   the build slot. One panel shows at a time; the others are hidden, not unmounted, so a tick in
   flight, a photo capture, the basket and the preview survive a switch.
2. **Aisle jump chips (S5).** Above the list, one chip per section with open lines,
   `Produce 4 · Protein 2`. A tap scrolls to that section. The row wraps; it never scrolls sideways.
3. **Value per dollar (B3).** On Budget, each open line with a fresh price and a known food shows
   cost per 100 g and cost per 30 g protein. A recipe card with a complete cost shows cost per
   30 g protein. Any unknown input shows `—`.
4. **Pantry savings and freshness (B4).** On Pantry: "Your stock saved about $X on this list"
   when prices are on, from lines whose confirmed stock lowered the amount to buy. Pantry items
   whose confirmation is 11–14 days old get a "Still have it?" prompt that re-confirms them.
5. **Cook from what you have (R2).** On Plan, recipes ranked by the share of their required
   ingredients that are in the pantry (active confirmation with an amount) or on the current list.
   Each card says "x of y in pantry or on list" or "Missing N", and "Add missing to list" adds
   the missing names. The app never says "you have enough".
6. **Taste in recipes and the planner (R3).** An open-world account's `pref-2` taste values reach
   recipe search, the coach's recipe suggestions and the shopping planner. A closed-world account,
   or any failure to read taste, ranks exactly as before.
7. **Recipe filter chips (R4).** Foods › Recipes gets chips: `≤ 15 min`, `No cook`,
   `≥ 35 g protein`, `Under $4 / serving` (only when the price book is on and the cost is USD) and
   cuisine chips.

## User Stories

1. As a shopper, I want the list alone on screen, so that I do not scroll past the planner in the store.
2. As a planner, I want the build and preview on their own panel, so that the list does not push them down.
3. As a shopper, I want my place in the list kept when I look at the pantry, so that a switch costs nothing.
4. As a shopper, I want a tick I just made to finish even if I switch panels, so that no tick is lost.
5. As a planner, I want accepting a plan to bring me back to the list, so that I see what was added.
6. As a shopper, I want the bar to show which panel is open, so that I know where I am.
7. As a screen-reader user, I want the bar to be a labelled radio group, so that I can move between panels.
8. As a shopper with a long list, I want a chip for each section with its count, so that I can jump to Produce.
9. As a shopper, I want the chip row to wrap, so that there is never a sideways scroller.
10. As a shopper, I want the chips to update as I tick lines, so that the counts stay true.
11. As a budget shopper, I want cost per 30 g protein on each priced line, so that I can pick the cheapest protein.
12. As a budget shopper, I want cost per 100 g, so that I can compare package sizes.
13. As a budget shopper, I want `—` when the app does not know, so that I never trust a guessed number.
14. As a budget shopper, I want a stale price to show `—`, so that an old price does not mislead me.
15. As a recipe browser, I want cost per 30 g protein on a priced recipe, so that I can compare recipes.
16. As a recipe browser, I want no protein-per-dollar on a partly priced recipe, so that it is never understated.
17. As a pantry keeper, I want to see what my stock saved on this list, so that keeping a pantry feels worth it.
18. As a pantry keeper, I want the saving left out when a line has no price, so that the figure is never padded.
19. As a pantry keeper, I want to be told how many stocked lines had no price, so that I know the saving is partial.
20. As a pantry keeper, I want a prompt before a confirmation stops counting, so that I can keep it.
21. As a pantry keeper, I want "Still have it" to re-confirm the same amount, so that it counts 14 more days.
22. As a cook, I want recipes I can mostly make from my pantry and list first, so that I buy less.
23. As a cook, I want to see how many ingredients are missing, so that I can judge the trip.
24. As a cook, I want "Add missing to list", so that one tap fills the gap.
25. As a cook, I want an expired confirmation not to count as having it, so that the ranking is honest.
26. As a cook, I want a pantry row with no amount not to count, so that "have" means a confirmed amount.
27. As a cook, I want the app never to say I have enough, so that I am not told my amounts cover a recipe.
28. As a cook with a closed food world, I want recipe ranking unchanged, so that my results do not move.
29. As a cook with an open food world, I want recipes with foods I like ranked higher, so that suggestions fit me.
30. As a cook, I want a failed taste read to rank like before, so that an outage never empties my results.
31. As a recipe browser, I want a `≤ 15 min` chip, so that I can find quick meals.
32. As a recipe browser, I want a `No cook` chip, so that I can find meals with no cooking.
33. As a recipe browser, I want a `≥ 35 g protein` chip, so that I can find high-protein meals.
34. As a recipe browser, I want the protein filter applied before the result limit, so that a match is never cut off.
35. As a recipe browser, I want an `Under $4 / serving` chip when prices exist, so that I can find cheap meals.
36. As a recipe browser, I want no price chip when prices are off, so that I never filter on missing data.
37. As a recipe browser, I want cuisine chips, so that I do not type a cuisine name.
38. As a recipe browser, I want chips to combine, so that `No cook` and `≥ 35 g protein` work together.
39. As an account owner, I want none of this to read another account's data, so that my pantry stays mine.
40. As the operator, I want the price parts dark while `PRICE_BOOK_ENABLED` is off, so that production shows nothing new on prices.

## Implementation Decisions

- **D1. No migration.** Every 1b feature reads existing tables. Shopping stays behind the
  `RECIPE_PLANNING_USER_IDS` allowlist; the price parts stay behind `PRICE_BOOK_ENABLED` (off in
  production and left off).
- **D2. S4 panels.** The shopping view holds the selected panel in component state, default List.
  It is not in the URL (the Foods hash is taken by the tabs). The bar uses the shared segmented
  control, as the Foods tabs do. Panels: List (aisle chips, the list, week sections, Pick from your
  foods); Plan (plan notice, controls, ingredient picker, preview and its result, Cook from what you
  have); Pantry (Have already rows, photo capture, savings, near-expiry); Budget (the meter, the
  value table). The "More options" and "Have already" disclosures go: the panel is the
  disclosure. Inactive panels are rendered with `hidden`, never unmounted. Accepting a plan selects
  List before the reveal scroll.
- **D3. S5 chips.** One button per aisle group with open lines, text `<label> <count>`, in a
  wrapping row. Each aisle section gets a stable id; a tap calls `scrollIntoView` with the spring
  scroll the reveal already uses. The buttons are plain buttons, not toggles.
- **D4. B3 value module.** A new pure module computes the unit price from the quote
  `pickQuote` returns (fresh only): `amount / gramsPer`, where gramsPer is the item grams for an
  `each` quote and `gramsPerUnit` otherwise. Per 100 g = unit × 100. Per 30 g protein =
  unit × 30 / (protein per gram of the food). Any of these makes the result null and the screen
  `—`: no quote, stale-only or incompatible quote, no grams basis, no food id, no nutrition, zero
  protein. It does not use the package-rounded line cost: a cheaper unit price must read cheaper.
  Recipe: per serving ÷ protein per serving × 30, only when the recipe cost status is `priced` and
  the serving has protein.
- **D5. B4 savings.** For each open line with `confirmedStockGrams > 0` and a fresh quote:
  saved = cost of the full need − cost of `max(0, need − stock)`, using the same quote and the same
  package rounding as the list. Lines without a price count as unpriced and are named in the
  copy. The saving shows only when the price book is ready. Stock grams are those stored when the
  list was built; the copy says "on this list".
- **D6. B4 near-expiry.** A pantry row whose confirmation is 11–14 days old (inclusive, by local
  date) and whose amount counts gets "Still have it?". The button re-confirms the same grams
  through the pantry PUT with the row's revision; a revision conflict refreshes and says so.
- **D7. R2 have-keys.** Have = every live line on the current list (by normalised name) ∪ every
  pantry row whose amount counts and whose confirmation is within the 14-day box today. Ranking
  is client side over one `limit: 64` recipe fetch, by share of required ingredients that are had,
  descending, then fewer missing, then server order (stable). Only eligible recipes are listed.
  Copy is "x of y in pantry or on list" or "Missing N"; never "enough".
- **D8. R4 filters.** `≤ 15 min` → `maxMinutes 15`. `No cook` → `effort none`. Cuisine chip →
  `cuisine`. `≥ 35 g protein` → a new `minProtein` search param applied in the catalog filter
  before the limit. `Under $4 / serving` is a client filter over a limit-64 fetch, shown only when
  a result carries a cost and its currency is USD; it keeps only `priced` recipes with per serving
  under 4. "Batch-friendly" is cut: no recipe field says it.
- **D9. R3 taste loader.** One server loader returns taste values keyed by food name key, or
  `undefined` (never `{}`) for a closed world, a failed read or no values. It reuses the snapshot
  v3 taste path (admitted history, prior, graph) and maps pool ids to names. It is passed to every
  `findRecipeCandidates` call that ranks for an account and to `planShoppingPeriod`. Ranking only:
  no verdict changes; `pref2-baseline` and `ranking-boundary` stay green. It is the last commit and
  is cut if the keys do not line up.

## Testing Decisions

- Test behaviour through the component or the pure module, never private helpers.
- S4: a render test that only one panel is visible at a time and that a switch keeps the tick
  queue; existing Shopping UI tests click the segment they need. `tests/design/scrollbars.test.ts`
  stays green (no new nested scroller).
- S5: chip labels and counts, and a tap scrolls the section.
- B3: one table row per unknown input (no quote, stale, incompatible, no food id, no protein,
  partial recipe), each `—`; a known row with exact numbers.
- B4: saving equals the package-rounded difference; unpriced lines counted; off → nothing shown.
  Near-expiry: day 10 no prompt, 11 and 14 prompt, 15 no prompt (expired).
- R2 negatives first: a pantry row with no amount, a manual line that is checked off, and an
  expired confirmation never make an ingredient "had" or produce the word "enough"; then a recipe
  with all ingredients had ranks first.
- R4: `minProtein` filters before the limit (route test); the price chip hidden when no cost.
- R3: closed world and a failed read give `undefined`; baseline specs unchanged.
- Prior art: `tests/shopping/ui.test.tsx`, `tests/shopping/pricing.test.ts`,
  `tests/recipes/*`, `tests/meals/pref2-baseline.test.ts`.

## Out of Scope

- Cost per 30 g protein on the Foods tab rows (the Foods tab does not read the price book).
- Batch-friendly chip (no data).
- Any change to `PRICE_BOOK_ENABLED` in production.
- Server-side pantry-first ranking; the staged Shopping rollout (owner gate Q4).

## Further Notes

- The price parts (B3, B4 savings, the Under $4 chip) are proven by tests and a local flag-on
  smoke only. Production keeps them dark.
- R3 changes recipe and planner order for open-world accounts on the allowlist and the coach, with
  no flag. The merge question names it.
