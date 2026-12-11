# 04: Pantry savings and near-expiry prompt (B4)

**What to build:** on Pantry, "Your stock saved about $X on this list" and a "Still have it?" re-confirm for items confirmed 11–14 days ago.

**Blocked by:** 01.

**Status:** ready-for-agent

**Done when:** `pnpm vitest run tests/shopping/pantry-value.test.ts` passes: savings equal the package-rounded difference, unpriced lines are counted, and the prompt shows on days 11 and 14 only of 10/11/14/15.

- [ ] Re-confirm sends the row's revision and grams.
- [ ] Savings hidden while prices are off.
