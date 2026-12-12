# 04: Recall data (S9)

**What to build:** `food_recalls` (migration B, shared read, service-role write) filled daily by `GET /api/cron/food-recalls` from openFDA food enforcement, with GTINs from `extractGtins`.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

**Done when:** `pnpm vitest run tests/shopping/recall-fetch.test.ts` passes on the stored openFDA fixture, including a failed fetch writing nothing and the cron secret check.

- [ ] Cron entry in `vercel.json`; down file; backup list.
