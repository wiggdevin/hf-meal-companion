# 07: Ingredient swap in a recipe (R6)

**What to build:** Swap on a recipe ingredient lists up to 6 foods admitted by `candidateFoods` under the current rules token; whole-dish rules (kosher meat and dairy via the plate-rule check) withhold candidates; a pick is re-checked before it is kept; macros update in the view and Cook; cost only with prices on; a 409/503 or stale token offers none.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

**Done when:** `pnpm vitest run tests/recipes/swap-route.test.ts tests/recipes/swap-view.test.tsx` passes, including a blocked and an unverified food never offered, 409 and 503 giving none, a stale token showing none, butter withheld from a chicken recipe for a kosher account, and a failed re-check dropping the pick.
