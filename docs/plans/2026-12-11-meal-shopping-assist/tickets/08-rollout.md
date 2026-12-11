# 08: Rollout

**What to build:** the change is documented and proven end to end before review.

**Blocked by:** 01–07.

**Status:** ready-for-agent, plus one human step

**Handoff (human):** the owner reviews the 01b section labels and applies nothing; the migration
is applied to production by a Mac session before the code merges (AGENTS.md rule).

**Done when:** `pnpm lint`, `pnpm exec tsc --noEmit`, one local `pnpm test` and CI pass, and the
390 px smoke (7-day list with budget, manual line, price at check-off in Shop mode, reload, same
known subtotal and unpriced count) passes.

- [ ] `docs/code-map.md` row: tables, routes, flag, deploy order.
- [ ] `.env.example` names `PRICE_BOOK_ENABLED`.
- [ ] PR first line says the migration must reach production before merge.
