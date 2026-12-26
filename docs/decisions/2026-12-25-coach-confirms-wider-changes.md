# Decision 2026-12-25 — the coach asks before it changes the targets or several days

The two owner directions differed:
- 2026-12-08 (`2026-12-08-coach-confirms-safety-removals.md`): only an action that removes
  food-safety protection waits for a Confirm tap. `set_targets` and meal changes apply at once.
- 2026-12-12 (`docs/plans/2026-12-12-jados-master-plan.md`, authority table): "Confirm current
  preview" for "Regenerate several days, change targets, publish, share health data or buy".

The coach upgrade plan of 2026-12-24 put the difference to the owner with the newer direction as the
default, and the owner told the work to go on. So the newer one holds. The owner has not ruled on
this point by itself: going back is one line in `needsConfirmation`.

These wait for a Confirm tap, besides what 2026-12-08 names:
- `set_targets`.
- `update_profile` with a `goal` or an `activityLevel`, because the targets are worked out from them.
- `set_slot_meal` for more than one date, and `plan_meals` always.
- Each `set_slot_meal` of an answer that changes meals on more than one day, when the days cannot be
  one plan (`markSeries`). A part for a day that is over, or for a meal they had, is left out and named.

These still apply at once with Undo: a change to one meal, one day or one entry, a mark, a weigh-in,
body facts such as height or birth year, units, the usual meal times, and the training plan.

The card says what changes: the targets that count now, or the days. The answer says that nothing is
saved until the tap (`waitingText`). A newer proposal dismisses an older one only when it sets all
that the older one would: the same day types and numbers, profile fields, or meal and dates. Once a
newer change of one meal is saved, an older proposal that still waits leaves that meal out and says
so. A tap can come days later, so a series leaves the days that are over and the meals that were
eaten, and says so.
