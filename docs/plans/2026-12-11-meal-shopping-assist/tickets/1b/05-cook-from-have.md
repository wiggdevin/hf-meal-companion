# 05: Cook from what you have (R2)

**What to build:** on Plan, eligible recipes ranked by the share of required ingredients in the pantry or on the list, with "Missing N" and "Add missing to list".

**Blocked by:** 01.

**Status:** ready-for-agent

**Done when:** `pnpm vitest run tests/shopping/cook-from-have.test.ts` passes, including the three negative cases (no-amount pantry row, checked manual line, expired confirmation) and no text matching /enough/i.

- [ ] A recipe with every ingredient had ranks first.
- [ ] Add missing calls the existing add-items action.
