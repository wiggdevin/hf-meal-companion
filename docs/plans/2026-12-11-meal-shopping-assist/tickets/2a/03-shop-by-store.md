# 03: Shop by store (S8)

**What to build:** with a saved store, the list header has By aisle · By store; each line can be assigned to a saved store through the line PATCH (`store_place_id`), and By store groups by store in its walk order, then "No store".

**Blocked by:** 01.

**Status:** ready-for-agent

**Done when:** `pnpm vitest run tests/shopping/shop-by-store.test.tsx tests/shopping/line-store-route.test.ts` passes, including rejection of another account's or an unsaved store.

- [ ] By aisle unchanged; aisle chips follow the visible groups.
