// Single-line slot mutations (add/remove/set_slot_item) sharing one undo token shape.
import { z } from "zod";
import { SLOT_IDS, type SlotId } from "@/lib/coach/types";
import type { FoodComponent, SlotOverride } from "@/lib/types";
import {
  actionItem, foodName, grams, groundedActionItemSchema, groundedBaseSchema,
  groundedNamedFoodSchema, LOCAL_DATE, localDate,
  type GroundedActionItem, type GroundedBase, type GroundedNamedFood, type PlanSlot,
} from "@/lib/coach/actions/fields";
import { itemLine, slotName } from "@/lib/coach/actions/copy";
import { act, clarification, clarify, flagged, groundItems, groundNamedFood } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec, GroundKit } from "@/lib/coach/actions/spec";

export type SlotUndoState = {
  date: string; slot: SlotId; baseMealId: string | null; planned: FoodComponent[];
  previous: SlotOverride | null; applied?: FoodComponent[]; mutationId?: string; title?: string | null;
};
export type SlotItemEdit =
  | { op: "add"; component: FoodComponent }
  | { op: "remove"; index: number; component: FoodComponent }
  | { op: "set"; index: number; before: FoodComponent; after: FoodComponent };
type SlotItemToken = { kind: "add_slot_item" | "remove_slot_item" | "set_slot_item"; edit?: SlotItemEdit } & SlotUndoState;

const addInput = z.object({ kind: z.literal("add_slot_item"), date: localDate(), slot: z.enum(SLOT_IDS), item: actionItem });
const removeInput = z.object({ kind: z.literal("remove_slot_item"), date: localDate(), slot: z.enum(SLOT_IDS), name: foodName });
const setInput = z.object({ kind: z.literal("set_slot_item"), date: localDate(), slot: z.enum(SLOT_IDS), name: foodName, grams });

async function groundNamedLine<I extends { name: string }>(input: I, itemGrams: number | null, kit: GroundKit) {
  const food = await groundNamedFood(kit.userId, input.name, itemGrams, kit.profile, kit.ports);
  return food === null ? clarify<I & GroundedNamedFood & GroundedBase>(clarification(input.name))
    : act((actionId) => ({ ...input, ...food, actionId, flagged: flagged([food]) }));
}

export const addSlotItem: ActionSpec<{
  kind: "add_slot_item"; input: z.infer<typeof addInput>;
  action: GroundedBase & { kind: "add_slot_item"; date: string; slot: PlanSlot; item: GroundedActionItem };
  token: SlotItemToken;
}> = {
  kind: "add_slot_item", input: addInput, wire: { named: ["date", "slot", "item"] },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("add_slot_item"), date: z.string().regex(LOCAL_DATE), slot: z.enum(SLOT_IDS), item: groundedActionItemSchema }),
  ground: async (input, kit) => {
    const grounded = await groundItems(kit, [input.item]);
    return "missing" in grounded ? clarify(...grounded.missing)
      : act((actionId) => ({ ...input, actionId, flagged: flagged(grounded.items), item: grounded.items[0] }));
  },
  history: (a) => ` ${a.slot} → ${itemLine(a.item)}`,
  prompt: { rank: 30, lines: ["  add_slot_item / remove_slot_item / set_slot_item — one line of a slot."] },
  card: { title: (a) => `Added to ${slotName(a.slot)}`, lines: (a) => [a.item], macroItems: (a) => [a.item] },
};

export const removeSlotItem: ActionSpec<{
  kind: "remove_slot_item"; input: z.infer<typeof removeInput>;
  action: GroundedBase & { kind: "remove_slot_item"; date: string; slot: PlanSlot } & GroundedNamedFood;
  token: SlotItemToken;
}> = {
  kind: "remove_slot_item", input: removeInput, wire: { named: ["date", "slot", "name"] },
  replay: groundedNamedFoodSchema.extend({ ...groundedBaseSchema, kind: z.literal("remove_slot_item"), date: z.string().regex(LOCAL_DATE), slot: z.enum(SLOT_IDS) }),
  ground: (input, kit) => groundNamedLine(input, null, kit),
  history: (a) => ` ${a.slot} → ${a.name}`,
  card: { title: (a) => `Removed ${a.name} from ${slotName(a.slot)}`, lines: (a) => [{ name: a.name, grams: null }] },
};

export const setSlotItem: ActionSpec<{
  kind: "set_slot_item"; input: z.infer<typeof setInput>;
  action: GroundedBase & { kind: "set_slot_item"; date: string; slot: PlanSlot; grams: number } & GroundedNamedFood;
  token: SlotItemToken;
}> = {
  kind: "set_slot_item", input: setInput, wire: { named: ["date", "slot", "name", "grams"] },
  replay: groundedNamedFoodSchema.extend({ ...groundedBaseSchema, kind: z.literal("set_slot_item"), date: z.string().regex(LOCAL_DATE), slot: z.enum(SLOT_IDS), grams }),
  ground: (input, kit) => groundNamedLine(input, input.grams, kit),
  history: (a) => ` ${a.slot} → ${a.name} ${Math.round(a.grams)} g`,
  // No macro strip: grounded row may differ from the slot's own food scaled by apply.
  card: { title: (a) => `Changed ${a.name} to ${a.grams} g`, lines: (a) => [{ name: a.name, grams: a.grams }] },
};
