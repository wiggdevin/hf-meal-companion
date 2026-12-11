# 01: Twelve sections and the curated section table (S1)

**What to build:** every list grouped by store section (Foods lists, the shopping list, the pick
list) uses the twelve sections of spec D8, in walking order, from a curated table that covers
every `FOOD_DB` row, then household keywords, the family table, the role rule and Other.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

**Done when:** `pnpm exec vitest run tests/foods/aisle.test.ts tests/foods/section-table.test.ts`
passes, and the table puts at least 95 % of the 523 rows outside Other.

- [ ] `Aisle` gains the five new ids; existing ids stay verbatim; `AISLES` is the D8 order and labels.
- [ ] A checked-in section table maps every `FOOD_DB` id to exactly one valid section.
- [ ] Frozen-sold prepared dishes go to Frozen; made-to-order dishes stay Other; at most 26 rows in Other.
- [ ] Household keywords and the family → section table (every family covered) work for typed lines.
- [ ] Role fallback: carb → grains, fat → pantry, protein → other.
- [ ] `aisleOf` takes an optional overrides map keyed by normalized full name (used by 03).
- [ ] The section sample from 01b agrees with the table on at least 95 of 100 rows.
- [ ] Existing callers compile and their tests pass.
