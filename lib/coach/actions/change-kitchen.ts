// change_kitchen: what they have at home now, and what is gone. The server reads the amounts and finds what is gone; the phone writes, and keeps the old rows for Undo.
import { z } from "zod";
import { groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { isAre, isThat, quoted, THE } from "@/lib/coach/actions/change-shopping-list";
import { clarify } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec, KitchenRow } from "@/lib/coach/actions/spec";
import { foodNameKey, foodsNamed } from "@/lib/coach/food-names";
import { quickAddParts } from "@/lib/shopping/quick-add";
import type { PantryItem } from "@/lib/shopping/types";

const DOES = ["have", "gone"] as const;
type Wish = { does: (typeof DOES)[number]; name: string };
/** A row of the kitchen as it is written again. */
export type OldStock = Pick<PantryItem, "name" | "identity" | "confirmedGrams">;
/** For Undo: `wrote` is the amount that the row got, and `was` the row before it. Without `was` the row is new. */
export type StockWas = { itemId: string; name: string; wrote: number | null; was?: OldStock };
type Types = {
  kind: "change_kitchen"; input: { kind: "change_kitchen"; wishes: Wish[]; unread?: string[] };
  /** `typed` goes to the server in their own words, and `have` says how it was read. */
  action: GroundedBase & { kind: "change_kitchen"; typed: string[]; have: { name: string; grams: number | null }[]; gone: { itemId: string; name: string }[] };
  token: { kind: "change_kitchen"; put: StockWas[]; gone: { stock: OldStock; requestId: string }[] };
};

const MAX_WISHES = 8, MAX_NAME = 160, MAX_FOODS = 24;
const WISH = /^\s*(have|gone)\b\s*:?\s*([^\s:][\s\S]*)$/i, ALL = /^(?:everything|all(?: of (?:it|them))?|(?:the|my) (?:whole|entire) (?:kitchen|pantry|fridge))$/i;
function wishOf(text: string): Wish | null {
  const [, does, rest = ""] = WISH.exec(text) ?? [], name = rest.trim();
  return does && name.length <= MAX_NAME ? { does: does.toLowerCase() as Wish["does"], name } : null;
}
const name = z.string().min(1).max(MAX_NAME);

const ALL_OF = /^(?:all|the (?:rest|last))(?: of)?\s+(?=\S)/i, USUAL = /^(?:milk|butter)$/;
/** "Gone: milk" is the milk, not the coconut milk. "Oil" with olive and canola oil at home can be both, so that is asked. */
function goneRow(rows: readonly KitchenRow[], said: string): KitchenRow[] | string {
  const food = said.replace(ALL_OF, "").replace(THE, ""), found = foodsNamed(rows, food), own = found.filter((row) => isThat(row.name, food));
  if (!found.length) return `I could not find ${food} in your kitchen.`;
  if (!own.length) return `I could not find ${food} in your kitchen. Do you mean ${quoted(found.map((row) => row.name), "or")}?`;
  const can = USUAL.test(foodNameKey(food)) ? own : found;
  return new Set(can.map((row) => foodNameKey(row.name))).size === 1 ? own : `"${said}" can be ${quoted(can.map((row) => row.name), "or")}. Which one is gone?`;
}
const amount = (grams: number | null) => (grams === null ? "" : ` ${Math.round(grams) || grams} g`);
const titleOf = ({ have, gone }: Pick<Types["action"], "have" | "gone">, [put, took, changed]: readonly [string, string, string]): string => {
  const what = (all: readonly { name: string }[]) => (all.length === 1 ? all[0].name : `${all.length} foods`);
  return !gone.length ? `${put} ${what(have)} in your kitchen` : !have.length ? `${took} ${what(gone)} out of your kitchen` : `${changed} ${have.length + gone.length} foods in your kitchen`;
};

export const changeKitchen: ActionSpec<Types> = {
  kind: "change_kitchen",
  input: z.object({ kind: z.literal("change_kitchen"), unread: z.array(z.string()).optional(), wishes: z.array(z.object({ does: z.enum(DOES), name })).max(MAX_WISHES) })
    .refine((a) => a.wishes.length + (a.unread?.length ?? 0) > 0, "one food or more"),
  wire: {
    named: [], stringsRest: { field: "wishes", max: MAX_WISHES }, fields: { wishes: z.array(z.string().max(700)).max(MAX_WISHES) },
    stringsDoc: ' — "have: 2 lb chicken" or "gone: rice" for each food',
    candidate: ({ kind, wishes }) => {
      const texts = (Array.isArray(wishes) ? wishes : []).filter((w): w is string => typeof w === "string" && w.trim() !== "");
      if (!texts.length) return null;
      const unread = texts.filter((text) => !wishOf(text)).map((text) => text.trim().slice(0, 80));
      return { kind, wishes: texts.flatMap((text) => wishOf(text) ?? []), ...(unread.length ? { unread } : {}) };
    },
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("change_kitchen"), typed: z.array(name).max(MAX_FOODS),
    have: z.array(z.object({ name, grams: z.number().positive().nullable() })).max(MAX_FOODS), gone: z.array(z.object({ itemId: z.uuid(), name })).max(MAX_FOODS) })
    .refine((a) => a.typed.length + a.gone.length > 0, "one food or more"),
  ground: async ({ wishes, unread = [] }, { ports, userId }) => {
    // "2 lb chicken, 12 eggs" in one string is two foods, as in the kitchen box of the Shop page.
    const typed = [...new Set(wishes.filter((w) => w.does === "have").flatMap((w) => quickAddParts(w.name).map((part) => part.name)))];
    const kitchen = ports.kitchen ? await ports.kitchen(userId, typed).catch((e: unknown) => { console.warn("coach could not read the kitchen", e); return null; }) : null;
    if (!kitchen) return clarify("I could not read your kitchen just now, so I changed nothing. Please ask me again.");
    const said = unread.map((text) => `I could not read "${text}", so I left that out.`), refused = new Set(kitchen.refused);
    if (refused.size) said.push(`I could not read a food in ${quoted([...refused].map((row) => `"${row}"`))}, so I left that out.`);
    const gone = new Map<string, Types["action"]["gone"][number]>(), have = kitchen.foods.map(({ name, grams }) => ({ name, grams })), rows = [...new Set(kitchen.foods.flatMap((food) => food.typed))];
    for (const wish of wishes.filter((w) => w.does === "gone")) {
      const found = ALL.test(wish.name) ? "Tell me which foods are gone. To empty your kitchen, open it on the Shop page." : goneRow(kitchen.rows, wish.name);
      if (typeof found === "string") said.push(found); else for (const row of found) gone.set(row.id, { itemId: row.id, name: row.name });
    }
    if (kitchen.foods.length > MAX_FOODS) return clarify(`That is ${kitchen.foods.length} foods, and I can write ${MAX_FOODS} at once. Tell me the first ones.`);
    return { clarifications: [...new Set(said)], ...(rows.length || gone.size ? { action: (actionId) => ({ kind: "change_kitchen", typed: rows, have, gone: [...gone.values()].slice(0, MAX_FOODS), actionId, flagged: [] }) } : {}) };
  },
  history: ({ have, gone }) => ` ${[...have.map((f) => `have ${f.name}${amount(f.grams)}`), ...(gone.length ? [`${quoted(gone.map((f) => f.name))} ${isAre(gone.map((f) => f.name))} gone`] : [])].join("; ")}`,
  card: {
    title: (a) => titleOf(a, ["Put", "Took", "Changed"]), pending: (a) => titleOf(a, ["Putting", "Taking", "Changing"]),
    lines: ({ have, gone }) => (have.length === 0 && gone.length === 1 ? [] : [...have, ...gone.map((f) => ({ name: `${f.name}: gone`, grams: null }))]),
  },
};
