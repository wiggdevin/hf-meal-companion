# Decision 2026-12-08 — the coach asks first only before removing food-safety protection

**Widened by `2026-12-25-coach-confirms-wider-changes.md`: new targets and changes to several days ask first too.**

Owner decision (Devin), 2026-12-08. It narrows the audit 2026-12-08 AI-3 fix and keeps the
ruling of 2026-09-15 (`2026-09-15-coach-applies-actions.md`) for every other action: the coach
may change the app itself, and each change applies on its own with Undo.

A Confirm tap is needed only for an action that removes food-safety protection:
- `remove_from_avoid`. A mark on "Eggs" holds "Egg" too, so the card names each food that comes
  off with the marks that hold it, and Confirm takes those marks off (`marksOf` in
  `lib/coach/avoid-now.ts`). When a mark came in that the card did not name, it asks again. The same goes for
  a confirmed `add_to_eats`. Undo puts each mark back, on the phone that made the change.
- `add_to_eats` for a food the full policy does not clear. The server judges it with the
  account's confirmed dietary rules and the full evidence check (`lib/coach/eats-clearance.ts`).
  Unknown is not cleared. A food the rules block outright is refused, not proposed.
- `update_profile`, only when it removes or weakens allergens, medical conditions,
  dietary-profile rules or custom avoid rules. Today `update_profile` has no such field, so it is
  never gated. A kind that gains one must be added to `needsConfirmation`.

`set_targets`, `delete_entry` and every action that replaces or edits a meal, an item, a
Favored mark or a weigh-in apply on their own with Undo.

A Confirm never overrides a medical hold. A confirmed action still runs through the policy and
the holds.

Known limit: the phone applies coach writes through the same sync ops as a user tap, so the
server cannot tell a confirmed coach write from an unconfirmed one. Closing that needs a marker
on the sync op and a migration; it is not built.
