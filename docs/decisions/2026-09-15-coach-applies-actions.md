# Ruling 2026-09-15 — the coach may act, with Undo

Devin, 2026-09-15, in chat: the AI coach must be able to create and log meals on Sasha's behalf,
clarify quantity first, and add / move / edit / increase / decrease her plan.

This supersedes Phase 7's "propose, never commit" (`docs/specs/phase-7-coach.md` goal and
out-of-scope §, acceptance criteria 1 and 3) and features.md F-094's "always requires user
confirmation" for the actions listed in `docs/specs/phase-8-coach-actions.md`.

What stays:
- The server still writes nothing during a coach turn. Actions are grounded and returned; the
  phone applies them through the same client write paths she uses by hand.
- Logging marks, never refuses (2026-09-14). A blocked or off-plan item is flagged on the card.
- A calorie change never moves protein (`lib/scaling.ts`); a direct portion instruction is an
  edit, not a scale.
- No invented quantities. Missing grams → one question, no action.

What changes: her chat instruction is the confirmation. The action card with Undo replaces the
confirm sheet for coach-originated writes.

Amended 2026-12-08 (audit AI-3): the model's output can be steered by text it reads (food names,
labels, documents), so the chat instruction is no longer the confirmation for an action that takes
away a safety mark or changes or deletes stored data: `remove_from_avoid`, `set_targets`,
`update_profile`, `delete_entry`, and `add_to_eats` on a food the account's rules block or could not
check. Those show a proposal card and write nothing until the user taps Confirm
(`lib/coach/actions/confirm.ts`, features.md F-119). Every other action still applies at once, with Undo.
