# 03: Section overrides (S2)

**What to build:** on the shopping list a person moves a line to another section; the move is
saved on the account and every shopping surface (list, Shop mode, pick list) shows it there. A
failed save rolls the move back.

**Blocked by:** 01.

**Status:** ready-for-agent

**Done when:** the overrides route tests and the cross-user RLS test pass, and a moved line stays
in its new section after a reload in the 390 px browser check.

- [ ] One new migration (with its down file) creates `user_aisle_overrides` as spec D9 says.
- [ ] GET/PUT/DELETE `/api/shopping/aisles` behind Shopping access, limiter, no-store.
- [ ] The table is in the backup list with its primary key.
- [ ] Shopping surfaces pass the overrides map to `aisleOf`; Foods lists do not.
- [ ] Overrides clear when the signed-in account changes.
