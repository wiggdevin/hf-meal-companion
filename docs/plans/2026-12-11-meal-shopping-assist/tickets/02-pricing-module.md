# 02: Pure pricing module (D3–D7)

**What to build:** one pure module, shared by the server and the phone, that picks a quote for a
line, prices a whole list into a `PriceSummary`, and costs a recipe per serving and per batch.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

**Done when:** `pnpm exec vitest run tests/shopping/pricing.test.ts` passes with every case listed
under "Price module" in the spec's Testing Decisions.

- [ ] `pickQuote` follows D3: match, 30-day staleness, compatibility, same store first, stable ties.
- [ ] Quote keys follow D4 (identity key, else `name:` + normalized full name).
- [ ] Line cost follows D5: package, weight, each (item weight from a one-item portion), volume
      (food's own volume portion), the gram-less manual line exception, monthly windows.
- [ ] `priceList` returns the D6 summary, including `readComplete` and the meter words function.
- [ ] `recipeServingCost` follows D7, grouping by identity before package rounding.
- [ ] The planner and `aggregateShopping` are unchanged.
