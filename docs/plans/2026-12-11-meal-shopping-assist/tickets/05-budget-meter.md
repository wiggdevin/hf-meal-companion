# 05: Budget meter (B2)

**What to build:** the shopping list and the build preview show the meter of spec D6 (known
subtotal, priced count, budget verdict only when complete); a list can carry a currency without a
budget.

**Blocked by:** 02, 04.

**Status:** ready-for-agent

**Done when:** with the flag on, the list shows "Known so far … · n of m priced" for a partly priced
list; with the flag off, the preview body equals the pre-change fixture.

- [ ] `getPeriod` pages lines and windows; a short or failed page sets `readComplete: false`.
- [ ] With the flag on, the preview and accept drop the planner's budget notes and per-line price
      reasons and carry the server-computed store-neutral summary instead.
- [ ] The Budget step keeps a chosen currency when the budget is blank.
- [ ] The list meter recomputes after a quote saves.
