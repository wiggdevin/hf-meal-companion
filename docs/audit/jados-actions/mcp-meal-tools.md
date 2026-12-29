# MCP meal tools: design table (JA-001, JA-002)

2026-12-13. What a connected agent can see and do with meals, and what stays missing.

**Scope rule.** A token holder agreed to the words Settings showed
(`components/settings/AiConnectorsSection.tsx`, `scopeNames`). `read` says "Read meals, targets, health
data and coach chats". `log:write` says "Set water totals. Ask the coach (also needs read)". `constraints:write` says "Change food and
health rules". `foods:write` is reserved. So no published scope covers marking a meal eaten, changing
meals per day or changing a slot. Putting those under `log:write` would give every existing water token
the right to change meals, which nobody agreed to.

| Step | Tool | Scope | Inputs | Server check | Preview | Idempotency | Undo | State |
|---|---|---|---|---|---|---|---|---|
| JA-001 | `get_today` | `read` | `date?` | Token's own `user_id` on every account query; a failed plan read is an error | n/a | read | n/a | **Built** |
| JA-001 | `get_nutrition_totals` | `read` | `from`, `to` (31 days) | Same | n/a | read | n/a | **Built** |
| a | `preview_day` | `read` | `date?` | Same; a failed settings, plan or recipe read is an error | It is the preview | read; returns the revisions it read | n/a | **Built** |
| b | mark a planned meal eaten, and undo | none covers it | `date`, `slot`, `requestId` | Slot holds a saved plate or an accepted recipe | not needed | operation id from `requestId`; same id with other content = 409 `idempotency_conflict` | a second operation with a null `eaten_at` | **Blocked** |
| c | meals per day: preview, apply | none covers it | `mealsPerDay`, `revision`, `requestId` | `user_settings.rev` equals the previewed one | see blockers | as b | apply the earlier count | **Blocked** |
| d | set or swap a slot's meal: preview, apply | none covers it | `date`, `slot`, foods, `revision`, `requestId` | `plan_days.rev`, then current admission at execution (hard rules, allergies, Avoid, usable nutrition) | see blockers | as b | restore the earlier override | **Blocked** |

## `get_today` and `get_nutrition_totals`

- Both count an eaten planned meal by the phone's own rules (`lib/plan/eaten-estimate.ts`,
  `lib/trends/series.ts`) through `lib/server/eaten-meals.ts`. There is no second rule set.
- Each `get_today` meal is `source: "planned"` or `"logged"`. `intake` adds both. `totals` stays the
  food log only, and `totals_exclude_planned_meals` says so on a day where that matters.
- **Once per slot.** A tick that nothing describes is dropped when a log under its slot is its record.
  The app's "counted in your log" mark drops the plate the same way. When a saved plate and a log share
  a slot without that mark, Today adds both (the log can be a side dish). The tools do the same, and the
  planned row carries `same_slot_log: true`.
- **Unknown is null.** Today shows an estimate for an old tick that saved no food. The tools report
  null with `caveat: "nutrition_unknown"`, not the estimate.
- **Same lower bounds.** Both tools call a sum a lower bound in the same cases: a partly measured
  recipe, an item of unknown mass, a log entry with no items, an eaten meal nothing describes, a plan
  row that does not parse, or a logged item without that figure. `get_today` says so per macro
  (`partial`); `get_nutrition_totals` has one flag for energy and one for the three macros together.
- **No date means the account's own day.** A failed time-zone read is an error. Only an account with
  no valid zone is dated by UTC. `preview_day` does the same.

## `preview_day`: what the server knows

A day is only fully resolved on the phone. The phone fills empty slots from its verified food set and
meal snapshot, and those plates are not saved until the person edits or ticks one. `preview_day` calls
the same `resolveDay` without a food set, so it returns only saved content. Each slot has a state:

| State | Meaning |
|---|---|
| `eaten` | Ticked eaten. Figures follow the `get_today` rules. |
| `planned` | A saved plate or an accepted recipe, with its food-rule mark. |
| `cleared` | The person emptied the slot. |
| `chosen_on_phone` | Nothing is saved. Today may show a generated plate here. The server does not guess it. |

`computedFrom` holds `planRev`, `settingsRev` and `targetRev` (null when the account has no such row).
A saved plate that the server did not clear keeps its "not checked" mark; it is never shown as allowed.

## Why b, c and d are blocked

**All three: no scope.** Each needs a new token scope with its own words in Settings. The scope list is
also enforced in the database (`20270113090300_mcp_scopes`), so a new scope needs a migration.

**b, also:**
- An accepted recipe is logged and undone by `recipe_log_consumed` and `recipe_undo_consumed`. Both
  read `auth.uid()`. An MCP call runs as the service role, so both refuse it. A version that takes the
  account id needs a migration.
- A generated plate exists only on the phone. The phone saves its food in the same write as the tick
  (`lib/plan/tick-freeze.ts`). A tick from the server would save an eaten meal with no food.

**c, also:**
- Meals per day is one account setting, not a dated one. It changes every future date, so there is no
  bounded list of affected dates to preview.
- What changes on those dates is mostly generated plates, which the server cannot list.
- After a settings change the sync route recomputes the derived target
  (`app/api/sync/ops/route.ts`). That step is not in `apply_sync_op`, so a tool that calls only the
  database function would skip it. The step must move to a shared function first.

**d, also:**
- A preview with no apply call returns a revision that nothing uses. It is not shipped alone.
- Admission at execution exists for the account's candidate foods
  (`lib/server/candidate-foods.ts`). The apply call must use it, and must refuse on a failed or stale read.

## Needed to unblock, in order

1. Decide the scope and its Settings words (for example "Mark meals eaten and change your plan"), then
   the migration for the scope list. Existing tokens do not get it.
2. Recipe log and undo functions that take the account id and that only the service role can run.
3. Build b for saved plates and accepted recipes, then d, then c.

Not built and not started: reminders, permission tools, planning a whole day, and `GET /api/today`
(the iPhone read), which still lists logged meals only.
