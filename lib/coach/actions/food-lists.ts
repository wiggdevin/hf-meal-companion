// Four food-list marks (add/remove Avoid/Eats) sharing grounding, apply, and Undo.
import { z } from "zod";
import { CARDS } from "@/lib/coach/actions/cards";
import { foodName, groundedBaseSchema, groundedNamedFoodSchema, roleAdviceSchema, sameNameRefs, type GroundedBase,
  type GroundedNamedFood, type GroundedRoleAdvice } from "@/lib/coach/actions/fields";
import { act, clarification, clarify, flagged, groundNamedFood } from "@/lib/coach/actions/ground-kit";
import type { ListKind } from "@/lib/coach/actions/shared";
import type { ActionSpec, CardPart, GroundKit } from "@/lib/coach/actions/spec";
import { foodArgs, type IntentArgInput, type MissingArgs } from "@/lib/coach/intent-args";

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
    /** The marks on another form of the name that came off with it: "Eggs" for "Egg". */
    lifted?: { name: string; ids: string[]; note: string | null; rev: number }[];
    /** Only those came off: the food's own name was not on the list. */
    ownKept?: true;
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

function listMark<K extends ListKind>(kind: K, copy: { reply: (name: string) => string; eats: boolean }): ActionSpec<ListTypes<K>> {
  return {
    kind,
    input: z.object({ kind: z.literal(kind), name: foodName, ...(copy.eats ? { foodRefId: z.uuid().optional() } : {}) }) as z.ZodType<ListTypes<K>["input"]>,
    wire: copy.eats
      ? { named: ["name"], strings: ["foodRefId"], fields: { foodRefId: z.string().max(64) }, docLabel: "add/remove Eats", stringsDoc: " only when known" }
      : { named: ["name"] },
    replay: groundedNamedFoodSchema.extend({ ...groundedBaseSchema, kind: z.literal(kind), alsoFoodRefIds: sameNameRefs, roleAdvice: roleAdviceSchema }),
    ground: (input, kit) => groundListMark(input, kit),
    history: (action) => ` ${action.name}`,
    intent: {
      extract: ({ foodsMentioned }: IntentArgInput) => ({
        args: foodArgs(foodsMentioned), argConfidence: (foodsMentioned?.length ? { name: 1 } : {}) as Record<string, number>,
      }),
    },
    fastPath: { candidate: (args) => args.name ? { kind, name: args.name } : null, reply: (a) => copy.reply(a.name) },
    card: CARDS[kind] as CardPart<ListTypes<K>["action"]>,
  };
}

export const addToAvoid = listMark("add_to_avoid", {
  eats: false,
  reply: (name) => `Adding ${name} to your Avoid list.`,
});

export const removeFromAvoid = listMark("remove_from_avoid", {
  eats: false,
  reply: (name) => `Removing ${name} from your Avoid list.`,
});

export const addToEats = listMark("add_to_eats", {
  eats: true,
  reply: (name) => `Adding ${name} to your Favored list.`,
});

export const removeFromEats = listMark("remove_from_eats", {
  eats: true,
  reply: (name) => `${name} is no longer favored.`,
});
