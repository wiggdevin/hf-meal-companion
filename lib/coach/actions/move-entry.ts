// move_entry: updates the clock time of one logged entry (prompt line shared with move_slot).
import { z } from "zod";
import { CLOCK_TIME, clockTime, groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { act, clarify, knownEntry } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";

const input = z.object({ kind: z.literal("move_entry"), entryId: z.uuid(), at: clockTime() });
type Types = {
  kind: "move_entry"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "move_entry"; entryId: string; at: string; what: string };
  token: { kind: "move_entry"; date: string; entryId: string; previousAt: string; movedTo?: string };
};

export const moveEntry: ActionSpec<Types> = {
  kind: "move_entry", input,
  wire: { named: ["entryId"], strings: ["at"], fields: { at: z.string() } },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("move_entry"), entryId: z.uuid(), at: z.string().regex(CLOCK_TIME), what: z.string().max(200) }),
  ground: async (value, kit) => {
    const entry = await knownEntry(kit, value.entryId);
    return "clarification" in entry ? clarify(entry.clarification) : act((actionId) => ({ ...value, what: entry.what, actionId, flagged: [] }));
  },
  history: (a) => ` ${a.entryId} ${a.what} → ${a.at}`,
  example: { rank: 110, lines: () => [
    '  User: "move it to 1:30"',
    '  Final: { "kind": "final", "text": "Moved to 13:30.", "actions": [{ "kind": "move_entry", "entryId": "<the id from YOUR DAY>", "stringArgs": ["13:30"] }] }',
  ] },
  card: { title: (a) => `Moved ${a.what} to ${a.at}` },
};
