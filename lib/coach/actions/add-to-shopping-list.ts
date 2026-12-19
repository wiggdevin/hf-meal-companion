// add_to_shopping_list: plain manual items via stringArgs rest (max 8 for provider schema limits).
import { z } from "zod";
import { groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { passThrough } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import type { ShoppingLine } from "@/lib/shopping/types";

const shoppingItemName = z.string().min(1).max(160);
const MAX_ITEMS = 8;
const names = () => z.array(shoppingItemName).min(1).max(MAX_ITEMS);
const input = z.object({ kind: z.literal("add_to_shopping_list"), names: names() });

type Types = {
  kind: "add_to_shopping_list"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "add_to_shopping_list"; names: string[] };
  token: { kind: "add_to_shopping_list"; lines: ShoppingLine[] };
};

export const addToShoppingList: ActionSpec<Types> = {
  kind: "add_to_shopping_list", input,
  wire: {
    named: [], stringsRest: { field: "names", max: MAX_ITEMS },
    fields: { names: z.array(shoppingItemName).max(MAX_ITEMS) },
    stringsDoc: " — the shopping items to add, each in the user's own words",
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("add_to_shopping_list"), names: names() }),
  ground: async (value) => passThrough(value),
  history: (a) => ` ${a.names.join(", ")}`,
  prompt: { rank: 120, lines: [
    "  add_to_shopping_list { stringArgs: [...names] } — add items to the user's current shopping",
    "    list, one per name (\"eggs\", \"oat milk\"). Only offered when Shopping is set up for this",
    "    account. Never a grams amount, never a dish to cook — just the words they asked to buy.",
  ] },
  example: { rank: 120, lines: () => [
    '  User: "add eggs and oat milk to my shopping list"',
    '  Final: { "kind": "final", "text": "Added eggs and oat milk to your list.", "actions": [{ "kind": "add_to_shopping_list", "stringArgs": ["eggs", "oat milk"] }] }',
  ] },
  card: {
    title: (a) => a.names.length === 1 ? `Added ${a.names[0]} to your list` : `Added ${a.names.length} items to your list`,
    pending: (a) => a.names.length === 1 ? `Adding ${a.names[0]} to your list` : `Adding ${a.names.length} items to your list`,
    lines: (a) => a.names.map((name) => ({ name, grams: null })),
  },
};
