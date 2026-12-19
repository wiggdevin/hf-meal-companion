// Four food-list marks (add/remove Avoid/Eats) sharing grounding, apply, and Undo.
import { z } from "zod";
import {
  foodName, groundedBaseSchema, groundedNamedFoodSchema, roleAdviceSchema, sameNameRefs,
  type GroundedBase, type GroundedNamedFood, type GroundedRoleAdvice,
} from "@/lib/coach/actions/fields";
import { displayName } from "@/lib/coach/actions/copy";
import { act, clarification, clarify, flagged, groundNamedFood } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec, ExamplePart, GroundKit, PromptPart } from "@/lib/coach/actions/spec";
import { foodArgs, type IntentArgInput, type MissingArgs } from "@/lib/coach/intent-args";

type ListKind = "add_to_avoid" | "remove_from_avoid" | "add_to_eats" | "remove_from_eats";
export const LIST_MARK_KINDS: readonly ListKind[] = ["add_to_avoid", "remove_from_avoid", "add_to_eats", "remove_from_eats"];
export type PrefBefore = {
  status: "eats" | "avoid"; note: string | null; role?: "protein" | "carb" | "fat"; noCook?: boolean;
} | null;

type ListTypes<K extends ListKind> = {
  kind: K;
  input: { kind: K; name: string; foodRefId?: string };
  action: GroundedBase & { kind: K; alsoFoodRefIds?: string[]; roleAdvice?: GroundedRoleAdvice } & GroundedNamedFood;
  token: {
    kind: K; foodRefId: string; refs?: { refId: string; previous: PrefBefore }[];
    localId: string | null; previous: PrefBefore; name?: string; appliedNote?: string | null;
    markRev?: number; localPrevious?: { status: "eats" | "avoid" | "neutral"; note: string | null } | null;
  };
  intentArgs: MissingArgs & { name?: string };
};

async function groundListMark<K extends ListKind>(input: ListTypes<K>["input"], kit: GroundKit) {
  const { userId, profile, ports } = kit;
  const [hit] = await ports.searchFoods(userId, input.name, 1);
  const food = hit === undefined ? null : await groundNamedFood(userId, input.name, null, profile, ports, hit);
  if (food === null) return clarify<ListTypes<K>["action"]>(clarification(input.name));
  // Widen using the catalog row's canonical name so sibling rows share the mark.
  const sameName = (await ports.sameNameRefIds?.(userId, hit.name)) ?? [];
  return act((actionId) => ({
    ...input, ...food, name: hit.name, actionId,
    flagged: input.kind === "add_to_avoid" || input.kind === "remove_from_eats" ? [] : flagged([food]),
    alsoFoodRefIds: sameName.filter((id) => id !== food.foodRefId),
  }));
}

function listMark<K extends ListKind>(kind: K, copy: {
  title: (name: string) => string; pending: (name: string) => string; reply: (name: string) => string;
  eats: boolean; prompt?: PromptPart; example?: ExamplePart;
}): ActionSpec<ListTypes<K>> {
  return {
    kind,
    input: z.object({ kind: z.literal(kind), name: foodName, ...(copy.eats ? { foodRefId: z.uuid().optional() } : {}) }) as z.ZodType<ListTypes<K>["input"]>,
    wire: copy.eats
      ? { named: ["name"], strings: ["foodRefId"], fields: { foodRefId: z.string().max(64) }, docLabel: "add/remove Eats", stringsDoc: " only when known" }
      : { named: ["name"] },
    replay: groundedNamedFoodSchema.extend({ ...groundedBaseSchema, kind: z.literal(kind), alsoFoodRefIds: sameNameRefs, roleAdvice: roleAdviceSchema }),
    ground: (input, kit) => groundListMark(input, kit),
    history: (action) => ` ${action.name}`,
    ...(copy.prompt ? { prompt: copy.prompt } : {}), ...(copy.example ? { example: copy.example } : {}),
    intent: {
      extract: ({ foodsMentioned }: IntentArgInput) => ({
        args: foodArgs(foodsMentioned), argConfidence: (foodsMentioned?.length ? { name: 1 } : {}) as Record<string, number>,
      }),
    },
    fastPath: { candidate: (args) => args.name ? { kind, name: args.name } : null, reply: (a) => copy.reply(a.name) },
    card: { title: (a) => copy.title(a.name), pending: (a) => copy.pending(a.name), lines: (a) => [{ name: a.name, grams: null }] },
  };
}

export const addToAvoid = listMark("add_to_avoid", {
  eats: false,
  title: (name) => `Added ${name} to your avoid list`,
  pending: (name) => `Adding ${name} to your avoid list`,
  reply: (name) => `Adding ${name} to your Avoid list.`,
  prompt: { rank: 100, lines: [
    "  add_to_avoid / remove_from_avoid / add_to_eats / remove_from_eats { name } — your two",
    "    exclusive food lists. Use the action whose words match your request; never invert one.",
  ] },
  example: { rank: 10, lines: () => [
    '  User: "Add watermelon to my avoid list"',
    '  Final: { "kind": "final", "text": "Watermelon is on your avoid list now.", "actions": [{ "kind": "add_to_avoid", "name": "watermelon" }], "memory": [] }',
  ] },
});

export const removeFromAvoid = listMark("remove_from_avoid", {
  eats: false,
  title: (name) => `Took ${name} off your avoid list`,
  pending: (name) => `Removing ${name} from your avoid list`,
  reply: (name) => `Removing ${name} from your Avoid list.`,
});

export const addToEats = listMark("add_to_eats", {
  eats: true,
  title: (name) => `${displayName(name)} → Favored`,
  pending: (name) => `Adding ${name} to your Favored list`,
  reply: (name) => `Adding ${name} to your Favored list.`,
  example: { rank: 70, lines: () => [
    '  User: "put salmon back on my eats list"',
    '  Final: { "kind": "final", "text": "Salmon is on your Favored list.", "actions": [{ "kind": "add_to_eats", "name": "salmon" }] }',
  ] },
});

export const removeFromEats = listMark("remove_from_eats", {
  eats: true,
  // Clears to neutral; never says it adds the food to Avoid.
  title: (name) => `Took ${displayName(name)} off Favored`,
  pending: (name) => `Marking ${name} no longer favored`,
  reply: (name) => `${name} is no longer favored.`,
  example: { rank: 80, lines: () => [
    '  User: "take salmon off my eats list"',
    '  Final: { "kind": "final", "text": "Salmon is no longer favored.", "actions": [{ "kind": "remove_from_eats", "name": "salmon" }] }',
  ] },
});
