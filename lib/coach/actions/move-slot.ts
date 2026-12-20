// move_slot: updates one plan slot's clock time on one date (prompt line shared with move_entry).
import { z } from "zod";
import { SLOT_IDS, type SlotId } from "@/lib/coach/types";
import type { FoodComponent, SlotOverride } from "@/lib/types";
import { CLOCK_TIME, clockTime, groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase, type PlanSlot } from "@/lib/coach/actions/fields";
import { slotName } from "@/lib/coach/actions/copy";
import { passThrough } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";

const input = z.object({ kind: z.literal("move_slot"), date: localDate(), slot: z.enum(SLOT_IDS), time: clockTime() });
type Types = {
  kind: "move_slot"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "move_slot"; date: string; slot: PlanSlot; time: string };
  token: { kind: "move_slot"; date: string; slot: SlotId; baseMealId: string | null; planned: FoodComponent[]; previous: SlotOverride | null; time?: string };
};

export const moveSlot: ActionSpec<Types> = {
  kind: "move_slot", input,
  wire: { named: ["date", "slot"], strings: ["time"], fields: { time: z.string() } },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("move_slot"), date: z.string().regex(LOCAL_DATE), slot: z.enum(SLOT_IDS), time: z.string().regex(CLOCK_TIME) }),
  ground: async (value) => passThrough(value),
  history: (a) => ` ${a.slot} → ${a.time}`,
  prompt: { rank: 40, lines: [
    "  move_slot { date, slot, stringArgs: [time] } changes a slot time; move_entry uses",
    "    { entryId, stringArgs: [at] } for an entry time.",
  ] },
  card: { title: (a) => `Moved ${slotName(a.slot)} to ${a.time}` },
};
