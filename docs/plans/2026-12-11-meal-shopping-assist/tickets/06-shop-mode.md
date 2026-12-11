# 06: Shop mode (S3)

**What to build:** a "Shop" view of the list for use in the store: sections in walking order, big
rows, ticks that work as today, a price row after each tick, a meter with the in-cart amount, the
screen kept awake.

**Blocked by:** 01, 03, 04, 05.

**Status:** ready-for-agent

**Done when:** the Shop mode component tests pass (tick saves whatever the price row does; failed
price shows "Not saved · Retry"; fold waits for an open price row; monthly ticks the current week's
window; rule marks show) and the 390 px smoke passes.

- [ ] Weekly and manual lines tick through the existing tick queue; monthly plan lines tick their window.
- [ ] Price row after the tick, prefilled from the newest quote for the key and store; retry reuses the request id.
- [ ] Currency asked once and saved on the list when missing.
- [ ] Wake Lock taken, retaken on visibility, released on exit; one quiet line when unsupported.
- [ ] Rows ≥ 56 px; done sections fold; meter with "at <store>" and in-cart amount.
