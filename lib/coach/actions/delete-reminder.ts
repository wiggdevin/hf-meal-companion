// delete_reminder: takes reminders away that the person names. Undo sets them again.
import { z } from "zod";
import { CARDS } from "@/lib/coach/actions/cards";
import { groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { act, clarify } from "@/lib/coach/actions/ground-kit";
import { reminderCopySchema, type ReminderCopy } from "@/lib/coach/actions/set-reminder";
import { REMINDER_GONE, reminderCopy } from "@/lib/coach/actions/shared";
import type { ActionSpec } from "@/lib/coach/actions/spec";

/** The model may send no longer lists than this. Three actions in one reply reach all 20. */
const MAX = 8;

const input = z.object({ kind: z.literal("delete_reminder"), ids: z.array(z.uuid()).min(1).max(MAX) });
type Types = {
  kind: "delete_reminder"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "delete_reminder"; reminders: ReminderCopy[] };
  token: { kind: "delete_reminder"; reminders: ReminderCopy[] };
};

export const deleteReminder: ActionSpec<Types> = {
  kind: "delete_reminder", input,
  wire: { named: [], stringsRest: { field: "ids", max: MAX }, fields: { ids: z.array(z.string()).max(MAX) }, stringsDoc: " from THEIR REMINDERS" },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("delete_reminder"), reminders: z.array(reminderCopySchema).min(1).max(MAX) }),
  ground: async ({ kind, ids }, { ports }) => {
    const reminders = [...new Set(ids)].flatMap((id) => { const known = ports.knownReminders?.get(id); return known ? [reminderCopy(known)] : []; });
    return reminders.length ? act((actionId) => ({ kind, reminders, actionId, flagged: [] })) : clarify(REMINDER_GONE);
  },
  history: (a) => ` ${a.reminders.map(({ id, text }) => `${id} "${text}"`).join(", ")}`,
  card: CARDS.delete_reminder,
};
