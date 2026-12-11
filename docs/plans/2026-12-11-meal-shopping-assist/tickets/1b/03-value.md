# 03: Cost per 100 g and per 30 g protein (B3)

**What to build:** on Budget, each open line shows cost per 100 g and per 30 g protein from a fresh price; recipe cards with a complete cost show cost per 30 g protein. Unknown shows `—`.

**Blocked by:** 01.

**Status:** ready-for-agent

**Done when:** `pnpm vitest run tests/shopping/value.test.ts` passes with one `—` row per unknown input and one exact known row.

- [ ] Uses the picked quote's unit price, not the package-rounded cost.
- [ ] Nothing shows while the price book is off.
