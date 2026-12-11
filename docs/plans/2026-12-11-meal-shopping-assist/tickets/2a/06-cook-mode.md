# 06: Cook mode (R5)

**What to build:** Cook in the recipe details opens a full-screen dialog with the ingredients at the accepted serving (or one serving), then one step per page with timers for steps that name a time; the screen stays awake via a shared wake-lock hook.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

**Done when:** `pnpm vitest run tests/recipes/cook-mode.test.tsx tests/recipes/step-timers.test.ts` passes, including amounts from an accepted snapshot by selection id (and one serving when two selections of a revision share the date), one serving otherwise, and no timer on a step with no time.
