# 07: Recipe cost (R1)

**What to build:** recipe cards show a cost per serving and the batch's whole-package cost when
every required ingredient is priced, "Partial: n of m priced" when some are, "Price unknown"
when none are.

**Blocked by:** 02, 04.

**Status:** ready-for-agent

**Done when:** a `GET /api/recipes` route test returns the D7 cost for a priced recipe when the
account has Shopping access and the flag is on, and no cost field otherwise.

- [ ] The plan builder's ingredient → identity rule moves to a shared module used by both.
- [ ] Currency from the first period with one, in list-picker order.
- [ ] `asOf` is the account day.
- [ ] Recipe cards render the three states.
