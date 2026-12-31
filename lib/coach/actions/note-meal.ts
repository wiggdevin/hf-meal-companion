// note_meal: writes, changes or removes the note of a logged entry or of a planned meal. The phone has the note that is there, and keeps it for Undo.
import { z } from "zod";
import { MEAL_SLOT_IDS } from "@/lib/coach/types";
import { dayLabel, displayName, slotName } from "@/lib/coach/actions/copy";
import { describedEnum, groundedBaseSchema, LOCAL_DATE, localDate, writtenDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { act, clarify, knownEntry } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";

const HOWS = ["add", "replace", "remove"] as const;
export const NOTE_MAX = 2000;
type MealSlot = (typeof MEAL_SLOT_IDS)[number];
type How = (typeof HOWS)[number];
/** A note is on an entry of the log, or on a planned meal of a date. */
export type NotePlace = { entryId: string } | { date: string; slot: MealSlot };
type Types = {
  kind: "note_meal"; input: { kind: "note_meal"; how: How; note?: string; entryId?: string; date?: string; slot?: MealSlot };
  /** With `remove`, `note` is the part that goes. Without it the whole note goes. */
  action: GroundedBase & { kind: "note_meal"; how: How; note?: string; at: NotePlace; what: string };
  /** `was` is the note before, `wrote` the one that the coach left there. Empty is no note. */
  token: { kind: "note_meal"; at: { entryId: string; date: string } | { date: string; slot: MealSlot }; was: string; wrote: string };
};
const note = z.string().trim().min(1).max(NOTE_MAX).optional();
/** Characters that nobody sees, that turn the text around, or that the database refuses. */
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u202A-\u202E\u2066-\u2069\uFEFF]/g;
/** "2027-02-30" is no day. */
const isDay = (date: string) => { const at = new Date(`${date}T12:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(date); };
const does = ({ how, note }: { how: How; note?: string }) => DOES[how === "remove" && note ? "replace" : how];
const DOES = { add: ["Added a note to", "Adding a note to"], replace: ["Changed the note on", "Changing the note on"], remove: ["Removed the note from", "Removing the note from"] } as const;

export const noteMeal: ActionSpec<Types> = {
  kind: "note_meal",
  input: z.object({ kind: z.literal("note_meal"), how: z.enum(HOWS), note, entryId: z.uuid().optional(), date: localDate().optional(), slot: z.enum(MEAL_SLOT_IDS).optional() }),
  wire: {
    named: ["entryId", "date", "slot"], strings: ["how", "note"], fields: { how: describedEnum(HOWS), note: z.string().max(NOTE_MAX) },
    candidate: ({ kind, how, note: text, entryId, date, slot }) => ({ kind, how: typeof how === "string" ? how.trim().toLowerCase() : how, ...(typeof text === "string" && text.replace(HIDDEN, "").trim() ? { note: text.replace(HIDDEN, "") } : {}),
      ...(entryId ? { entryId } : { ...(date ? { date: writtenDate(date) } : {}), ...(slot ? { slot } : {}) }) }),
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("note_meal"), how: z.enum(HOWS), note, what: z.string().min(1).max(200),
    at: z.union([z.object({ entryId: z.uuid() }), z.object({ date: z.string().regex(LOCAL_DATE), slot: z.enum(MEAL_SLOT_IDS) })]) }),
  ground: async ({ kind, how, note: text, entryId, date, slot }, kit) => {
    const entry = entryId ? await knownEntry(kit, entryId) : null;
    if (entry && "clarification" in entry) return clarify(entry.clarification);
    if (!entry && (!slot || !date || !isDay(date))) return clarify("Which meal is the note for? I left the notes as they are.");
    const what = entry ? entry.what.slice(0, 200) : `${displayName(slotName(slot!))} on ${dayLabel(date!)}`;
    if (how !== "remove" && !text) return clarify(`What should the note on ${what} say?`);
    return act((actionId) => ({ kind, how, ...(text ? { note: text } : {}), at: entryId ? { entryId } : { date: date!, slot: slot! }, what, actionId, flagged: [] }));
  },
  history: (a) => ` ${"entryId" in a.at ? a.at.entryId : `${a.at.slot} on ${a.at.date}`} ${a.how}${a.note ? `: ${a.note}` : ""}`,
  card: { title: (a) => `${does(a)[0]} ${a.what}`, pending: (a) => `${does(a)[1]} ${a.what}` },
};
