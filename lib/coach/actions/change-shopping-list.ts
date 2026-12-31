// change_shopping_list: ticks, renames, notes or removes lines that are on the list already. The server finds each line; the phone writes, and keeps the old one for Undo.
import { z } from "zod";
import { groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { clarify } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec, ShopLine } from "@/lib/coach/actions/spec";
import { foodNameKey, foodsNamed } from "@/lib/coach/food-names";
import type { ShoppingLine } from "@/lib/shopping/types";

const DOES = ["tick", "untick", "remove", "rename", "note"] as const;
type Does = (typeof DOES)[number];
/** One wish: `to` is the new name or the note, and an empty note takes the old one away. */
type Wish = { does: Does; name: string; to?: string };
/** A line as it is written again after it was removed. */
export type OldLine = Omit<ShoppingLine, "id" | "periodId" | "revision" | "ruleMark" | "pantryCheck">;
/** What one line gets. */
export type LineChange = { lineId: string; name: string; remove?: true; checked?: boolean; rename?: string; note?: string | null };
/** For Undo. `windowId` is the week that got the tick, on a list that is bought week by week. */
export type LineWas = { lineId: string; name: string; windowId?: string; wrote: Omit<LineChange, "lineId" | "name">; was: Partial<Pick<OldLine, "checked" | "name" | "note" | "identity" | "purchaseConversionStatus">> }
  | { name: string; removed: OldLine; requestId: string };
type Types = {
  kind: "change_shopping_list"; input: { kind: "change_shopping_list"; wishes: Wish[]; unread?: string[] };
  action: GroundedBase & { kind: "change_shopping_list"; periodId: string; lines: LineChange[] };
  token: { kind: "change_shopping_list"; periodId: string; lines: LineWas[] };
};

const MAX_WISHES = 8, MAX_NAME = 160, MAX_NOTE = 500;
/** The server takes 60 changes a minute, and Undo has to fit in as well. */
export const MAX_LINES = 30;
const WISH = /^\s*(tick|untick|remove|rename|note)\b\s*:?\s*(\S[\s\S]*)$/i, ALL = /^(?:everything|all(?: of (?:it|them))?|the (?:whole|entire) list)$/i, TICKED = /^(?:all |everything )?(?:the )?(?:that is )?(?:ticked|ticked off|checked|checked off|done)(?: (?:ones|items|lines|foods))?$/i;
function wishOf(text: string): Wish | null {
  const [, word, rest] = WISH.exec(text) ?? [];
  if (!word) return null;
  const does = word.toLowerCase() as Does, takesTo = does === "rename" || does === "note", cut = takesTo ? rest.indexOf(">") : -1;
  const name = (cut < 0 ? rest : rest.slice(0, cut)).trim(), to = cut < 0 ? undefined : rest.slice(cut + 1).trim();
  if (!name || name.length > MAX_NAME || (takesTo && to === undefined) || (does === "rename" && (!to || to.length > MAX_NAME)) || (to?.length ?? 0) > MAX_NOTE) return null;
  return { does, name, ...(to === undefined ? {} : { to }) };
}
const quoted = (names: readonly string[], last = "and") => { const all = [...new Set(names)]; return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} ${last} ${all.at(-1)}`; };
const isAre = (names: readonly string[]) => (new Set(names).size === 1 ? "is" : "are");

type Found = { lines: ShopLine[] } | { missing: true } | { either: string[] };
/** A tick is for a line that has none yet, when there is one: with "Oat milk" in the cart, "tick the milk" is the other one. */
function find(rows: readonly ShopLine[], { does, name }: Wish): Found {
  if (does === "tick" || does === "untick") { if (ALL.test(name)) return { lines: rows.filter((r) => r.checked === (does === "untick")) }; }
  if (does === "remove" && TICKED.test(name)) return { lines: rows.filter((r) => r.checked && r.manual) };
  const named = foodsNamed(rows, name), open = does === "tick" ? named.filter((r) => !r.checked) : does === "untick" ? named.filter((r) => r.checked) : [];
  const found = open.length ? open : named;
  if (!found.length) return { missing: true };
  // The same food can stand there twice: for the planned meals, and added by hand.
  return new Set(found.map((r) => foodNameKey(r.name))).size === 1 ? { lines: found } : { either: found.map((r) => r.name) };
}

const line = z.object({
  lineId: z.uuid(), name: z.string().min(1).max(MAX_NAME), remove: z.literal(true).optional(), checked: z.boolean().optional(),
  rename: z.string().min(1).max(MAX_NAME).optional(), note: z.string().max(MAX_NOTE).nullable().optional(),
});
const say = ({ name, remove, checked, rename, note }: LineChange): string => remove ? `${name}: removed` : `${name}: ${[
  ...(checked === undefined ? [] : [checked ? "ticked" : "not ticked"]), ...(rename ? [`now ${rename}`] : []), ...(note === undefined ? [] : [note ? `note "${note}"` : "no note"]),
].join(", ")}`;
const only = (lines: readonly LineChange[], key: "remove" | "checked", value: boolean) => lines.every((l) => l[key] === value && Object.keys(l).length === 3);
const titleOf = (lines: readonly LineChange[], [ticked, unticked, removed, changed]: readonly [string, string, string, string]): string => {
  const what = lines.length === 1 ? lines[0].name : `${lines.length} items`;
  return only(lines, "checked", true) ? `${ticked} ${what}` : only(lines, "checked", false) ? `${unticked} ${what}` : only(lines, "remove", true) ? `${removed} ${what} from your list` : `${changed} ${what} on your list`;
};

export const changeShoppingList: ActionSpec<Types> = {
  kind: "change_shopping_list",
  input: z.object({ kind: z.literal("change_shopping_list"), unread: z.array(z.string()).optional(),
    wishes: z.array(z.object({ does: z.enum(DOES), name: z.string().min(1).max(MAX_NAME), to: z.string().max(MAX_NOTE).optional() })).max(MAX_WISHES) })
    .refine((a) => a.wishes.length + (a.unread?.length ?? 0) > 0, "one change or more"),
  wire: {
    named: [], stringsRest: { field: "wishes", max: MAX_WISHES }, fields: { wishes: z.array(z.string().max(700)).max(MAX_WISHES) },
    stringsDoc: ' — "tick: milk", "untick: milk", "remove: milk", "rename: milk > oat milk" or "note: milk > 2 cartons" for each line',
    candidate: ({ kind, wishes }) => {
      const texts = (Array.isArray(wishes) ? wishes : []).filter((w): w is string => typeof w === "string" && w.trim() !== "");
      if (!texts.length) return null;
      const unread = texts.filter((text) => !wishOf(text)).map((text) => text.trim().slice(0, 80));
      return { kind, wishes: texts.flatMap((text) => wishOf(text) ?? []), ...(unread.length ? { unread } : {}) };
    },
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("change_shopping_list"), periodId: z.uuid(), lines: z.array(line).min(1).max(MAX_LINES) }),
  ground: async ({ wishes, unread = [] }, { ports, userId }) => {
    const list = ports.shopLines ? await ports.shopLines(userId).catch((e: unknown) => { console.warn("coach could not read the shopping list", e); return undefined; }) : undefined;
    if (list === undefined) return clarify("I could not read your shopping list just now, so I changed nothing. Please ask me again.");
    if (!list?.lines.length) return clarify("There is nothing on your shopping list for today, so there is nothing to change.");
    const lines = new Map<string, LineChange>(), said: string[] = unread.map((text) => `I could not read "${text}", so I left that out.`);
    const missing: string[] = [], same: string[] = [], planned: string[] = [], keepsName: string[] = [];
    for (const wish of wishes) {
      const found = find(list.lines, wish);
      if ("missing" in found) { missing.push(wish.name); continue; }
      if ("either" in found) { said.push(`"${wish.name}" can be ${quoted(found.either, "or")}. Which one do you mean?`); continue; }
      if (!found.lines.length) { said.push(wish.does === "remove" ? "Nothing that you added yourself is ticked, so I removed nothing." : wish.does === "tick" ? "Everything on your list is ticked already." : "Nothing on your list is ticked."); continue; }
      for (const row of found.lines) {
        const { id: lineId, name } = row, put = (change: Omit<LineChange, "lineId" | "name">) => { if (!lines.get(lineId)?.remove) lines.set(lineId, { ...lines.get(lineId), lineId, name, ...change }); };
        if (wish.does === "tick" || wish.does === "untick") { if (row.checked === (wish.does === "tick")) same.push(name); else put({ checked: wish.does === "tick" }); }
        // The planned meals need it, and the next build of the list would bring it back.
        else if (wish.does === "remove") { if (row.manual) lines.set(lineId, { lineId, name, remove: true }); else planned.push(name); }
        else if (wish.does === "rename") { if (row.manual && found.lines.length === 1) put({ rename: wish.to }); else if (row.manual) said.push(`${name} is on your list twice, so I did not rename it.`); else keepsName.push(name); }
        else put({ note: wish.to || null });
      }
    }
    if (missing.length) said.push(`I could not find ${quoted(missing, "or")} on your shopping list.`);
    if (same.length && !lines.size) said.push(`${quoted(same)} ${isAre(same)} that way already.`);
    if (planned.length) said.push(`${quoted(planned)} ${isAre(planned)} on the list for the meals that you planned, so I did not remove ${new Set(planned).size === 1 ? "it" : "them"}. I can tick ${new Set(planned).size === 1 ? "it" : "them"} off.`);
    if (keepsName.length) said.push(`${quoted(keepsName)} ${isAre(keepsName)} on the list for the meals that you planned, so the name stays. I can put a note on it.`);
    if (lines.size > MAX_LINES) return clarify(`That is ${lines.size} lines, and I can change ${MAX_LINES} at once. Tell me which ones, or do it on the Shop page.`);
    return { clarifications: [...new Set(said)], ...(lines.size ? { action: (actionId) => ({ kind: "change_shopping_list", periodId: list.periodId, lines: [...lines.values()], actionId, flagged: [] }) } : {}) };
  },
  history: (a) => ` ${a.lines.map(say).join("; ")}`,
  card: {
    title: (a) => titleOf(a.lines, ["Ticked off", "Unticked", "Removed", "Changed"]), pending: (a) => titleOf(a.lines, ["Ticking off", "Unticking", "Removing", "Changing"]),
    lines: (a) => (a.lines.length === 1 && (a.lines[0].remove || only(a.lines, "checked", true) || only(a.lines, "checked", false)) ? [] : a.lines.map((l) => ({ name: say(l), grams: null }))),
  },
};
