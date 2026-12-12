# 02: Walk order per store (S7)

**What to build:** each saved store has a hand-set section order (up/down sheet) and a suggested order learned from the first tick per section in Shop mode, offered as "Use the order from your last trip?" and never applied mid-trip.

**Blocked by:** 01.

**Status:** ready-for-agent

**Done when:** `pnpm vitest run tests/foods/aisle.test.ts tests/shopping/walk-order.test.tsx` passes, including `groupByAisle` with no order equal to today's output and Shop mode keeping its order after a tick.

- [ ] Optional order argument on `groupByAisle`; other callers unchanged.
- [ ] Suggestion card only when it differs; Use copies, Keep mine clears.
- [ ] Store menu in Shop mode shows with pricing off, selects by placeId; order frozen at store choice.
- [ ] Field-specific PATCH ops; stale rev 409; accept/dismiss conditional on suggestedAt.
