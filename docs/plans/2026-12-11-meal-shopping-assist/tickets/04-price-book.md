# 04: Price book storage and API (B1)

**What to build:** a person with Shopping access and the price-book flag can save a price for an
item, read their recent prices back, and delete a wrong one; retries never double a price.

**Blocked by:** 02, 03 (same migration file).

**Status:** ready-for-agent

**Done when:** the price route tests and the RLS integration test pass: owner reads only, no
authenticated writes, service-role write functions, soft delete keeps the request id.

- [ ] `user_price_quotes` as spec D10 says, with service-role record and delete functions.
- [ ] GET (90 days, paged), POST (201 / 200 replay / 409 fingerprint clash), DELETE (soft).
- [ ] 404 `recipe_pilot_unavailable` without Shopping access; 404 `price_book_unavailable` with the flag off.
- [ ] Strict zod body; basis and unit pairs; future `observedAt` refused.
- [ ] Backup list entry with key `id`.
- [ ] Phone client bound to the account, cleared on account change.
