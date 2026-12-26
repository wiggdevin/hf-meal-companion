// delete_entry: removes one logged entry; Undo restores the original entry and unit details.
import { z } from "zod";
import type { SlotId } from "@/lib/coach/types";
import type { StoodFor } from "@/lib/plan/eaten-estimate";
import type { LoggedFood } from "@/lib/types";
import { groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { act, clarify, knownEntry } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";

const input = z.object({ kind: z.literal("delete_entry"), entryId: z.uuid() });
type Types = {
  kind: "delete_entry"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "delete_entry"; entryId: string; what: string };
  token: {
    kind: "delete_entry"; date: string; entry: LoggedFood & { tz?: string };
    slot: SlotId | "snack"; eatenAt: string; title?: string | null;
    items: {
      foodRefId: string; grams: number | null; revisionId: number | null; name: string;
      qty?: number; unit?: string; perUnit?: Record<string, number>; portionId?: number | null; wasEdited?: boolean;
    }[];
    /** The planned meal came back with this deletion. This is what the slot was while the log stood for it. */
    stoodFor?: StoodFor;
  };
};

export const deleteEntry: ActionSpec<Types> = {
  kind: "delete_entry", input, wire: { named: ["entryId"] },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("delete_entry"), entryId: z.uuid(), what: z.string().max(200) }),
  ground: async (value, kit) => {
    const entry = await knownEntry(kit, value.entryId);
    return "clarification" in entry ? clarify(entry.clarification) : act((actionId) => ({ ...value, what: entry.what, actionId, flagged: [] }));
  },
  history: (a) => ` ${a.entryId} ${a.what}`,
  prompt: { rank: 60, lines: [
    "  delete_entry { entryId } — take a logged entry off the day. The id comes from YOUR DAY or",
    "    get_entries; never invent one.",
  ] },
  example: { rank: 100, lines: () => [
    '  User: "delete the eggs one" (its entryId is in YOUR DAY)',
    '  Final: { "kind": "final", "text": "That one is gone.", "actions": [{ "kind": "delete_entry", "entryId": "<the id from YOUR DAY>" }] }',
  ] },
  card: { title: (a) => `Deleted ${a.what}` },
};
