// delete_reminder: takes reminders away that the person names. Undo sets them again.
import { z } from "zod";
import { groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { act, clarify } from "@/lib/coach/actions/ground-kit";
import { REMINDER_GONE, reminderCopy, reminderCopySchema, type ReminderCopy } from "@/lib/coach/actions/set-reminder";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { dayLabel } from "@/lib/coach/actions/copy";
import { clock12 } from "@/lib/recipes-hub/put-in-meal";
import { daysSaid } from "@/lib/reminders/types";

/** The model may send no longer lists than this. Three actions in one reply reach all 20. */
const MAX = 8;

const input = z.object({ kind: z.literal("delete_reminder"), ids: z.array(z.uuid()).min(1).max(MAX) });
type Types = {
  kind: "delete_reminder"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "delete_reminder"; reminders: ReminderCopy[] };
  token: { kind: "delete_reminder"; reminders: ReminderCopy[] };
};
const whenSaid = ({ date, days, time }: ReminderCopy) => `${date ? dayLabel(date) : daysSaid(days ?? [])} at ${clock12(time)}`;

export const deleteReminder: ActionSpec<Types> = {
  kind: "delete_reminder", input,
  wire: { named: [], stringsRest: { field: "ids", max: MAX }, fields: { ids: z.array(z.string()).max(MAX) }, stringsDoc: " from THEIR REMINDERS" },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("delete_reminder"), reminders: z.array(reminderCopySchema).min(1).max(MAX) }),
  ground: async ({ kind, ids }, { ports }) => {
    const reminders = [...new Set(ids)].flatMap((id) => { const known = ports.knownReminders?.get(id); return known ? [reminderCopy(known)] : []; });
    return reminders.length ? act((actionId) => ({ kind, reminders, actionId, flagged: [] })) : clarify(REMINDER_GONE);
  },
  history: (a) => ` ${a.reminders.map(({ id, text }) => `${id} "${text}"`).join(", ")}`,
  prompt: { rank: 127, lines: [
    "  delete_reminder { stringArgs: [ids] } — takes reminders away, only when they ask for it. The",
    "    ids are in THEIR REMINDERS above, 8 in one action at most; never invent one. When you",
    "    cannot tell which one they mean, ask.",
  ] },
  example: { rank: 127, lines: () => [
    '  User: "stop reminding me to stretch"',
    '  Final: { "kind": "final", "text": "I deleted your reminder.", "actions": [{ "kind": "delete_reminder", "stringArgs": ["<its id from THEIR REMINDERS>"] }] }',
  ] },
  card: {
    title: ({ reminders }) => reminders.length === 1 ? `Deleted reminder: ${whenSaid(reminders[0])}` : `Deleted ${reminders.length} reminders`,
    lines: ({ reminders }) => reminders.map(({ text }) => ({ name: text, grams: null })),
  },
};
