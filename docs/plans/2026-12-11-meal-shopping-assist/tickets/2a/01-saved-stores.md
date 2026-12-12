# 01: Saved stores on the account (S6)

**What to build:** store picks in the build flow are saved to the account (`user_stores`, migration A) and read by the store step, Shop mode and the list on any device; picks in this browser are copied once, then the browser key is removed.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

**Done when:** `pnpm vitest run tests/shopping/stores-route.test.ts tests/shopping/stores-client.test.ts` passes, including two fresh clients for one account reading the same stores, the 12-store cap and cross-account denial.

- [ ] Migration A with down file, owner select RLS, writes only via service role, cap trigger with advisory lock, composite FK from lines, tenancy fixtures, backup list.
- [ ] Saved stores listed with Remove in the store step; import is insert-only and clears the key after a 200.
- [ ] `GET/PUT/DELETE /api/shopping/stores` behind `requireRecipeUser`.
- [ ] One-time import of non-null browser picks; storage-keys test updated.
