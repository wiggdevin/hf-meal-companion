// skip_slot / restore_slot: clears one meal slot for one date (or brings it back).
import { z } from "zod";
import { MEAL_SLOT_IDS, type SlotId } from "@/lib/coach/types";
import type { SlotOverride } from "@/lib/types";
import { groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { dayLabel, slotName } from "@/lib/coach/actions/copy";
import { passThrough } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";

type MealSlot = (typeof MEAL_SLOT_IDS)[number];
type Kind = "skip_slot" | "restore_slot";
export type SkipUndoToken<K extends Kind> = { kind: K; date: string; slot: SlotId; previous: SlotOverride | null; applied: SlotOverride | null };
type Types<K extends Kind> = {
  kind: K; input: { kind: K; date: string; slot: MealSlot };
  action: GroundedBase & { kind: K; date: string; slot: MealSlot }; token: SkipUndoToken<K>;
};

const specFor = <K extends Kind>(kind: K, verb: string, pending: string, extra: Partial<ActionSpec<Types<K>>> = {}): ActionSpec<Types<K>> => ({
  kind, input: z.object({ kind: z.literal(kind), date: localDate(), slot: z.enum(MEAL_SLOT_IDS) }),
  wire: { named: ["date", "slot"] },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal(kind), date: z.string().regex(LOCAL_DATE), slot: z.enum(MEAL_SLOT_IDS) }),
  ground: async (value) => passThrough(value),
  history: (a) => ` ${a.slot} on ${a.date}`,
  card: { title: (a) => `${verb} ${slotName(a.slot)} on ${dayLabel(a.date)}`, pending: (a) => `${pending} ${slotName(a.slot)} on ${dayLabel(a.date)}` },
  ...extra,
});

export const skipSlot = specFor("skip_slot", "Skipped", "Skipping", {
});

export const restoreSlot = specFor("restore_slot", "Brought back", "Bringing back");
