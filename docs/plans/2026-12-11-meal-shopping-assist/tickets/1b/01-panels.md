# 01: One panel at a time (S4)

**What to build:** a segmented bar List · Plan · Pantry · Budget on the Shopping screen. One panel shows; the others are hidden, not unmounted. Accepting a plan returns to List.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

**Done when:** `pnpm vitest run tests/shopping/panels.test.tsx tests/design/scrollbars.test.ts tests/shopping/ui.test.tsx` passes, with a test that only one panel is visible.

- [ ] The bar is a labelled tab list (the shared Segmented control) with 44 px targets.
- [ ] A tick in flight survives a panel switch.
- [ ] Existing Shopping tests select the panel they need.
