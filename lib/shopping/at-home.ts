/** What is at home now: what the person said, and what they ticked on a list since, less what they ate since. Pure. */
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { dateIn, PANTRY_BOX_DAYS } from "@/lib/shopping/focus";
import type { IngredientIdentity, PantryItem } from "@/lib/shopping/types";
import { isCooked, isShopFood, weekKey } from "@/lib/shopping/week/foods";

/** A food that was ticked on a list. `until`: the last day that this shop was for. `id` and `revision` are the line's. */
export type Bought = { id: string; revision: number; name: string; identity: IngredientIdentity; grams: number | null; at: string; until: string };
/** A food that was eaten. `share`: grams bought for one gram on the plate, when it was weighed cooked. */
export type Eaten = { name: string; grams: number | null; at: string; cooked: boolean; share: number };
/** A food that the person took out of the kitchen: what was bought before that is gone too. */
export type Gone = { name: string; at: string };

/** `lines`: the ticked lines that are in it. */
export type HomeItem = PantryItem & { lines: string[] };
/** `loose`: a shop whose meals are over is in there too, and nobody knows if any of that is left. "old" when it was the last one, "mixed" when there is a newer one. */
type Pile = { item: PantryItem; cooked: boolean; from: number; grams: number | null; most: number; lines: string[]; loose?: "old" | "mixed"; unsure?: boolean };
/** Weights in meals are rounded, so a last bite is nothing that anybody could cook with. */
const CRUMBS = 0.03;
const time = (at: string) => Date.parse(at) || 0;
const cookedItem = (item: Pick<PantryItem, "name" | "identity">) => isCooked({ name: item.name, cooked: item.identity.purchaseState === "cooked" || undefined });
const cookedName = (name: string) => isCooked({ name });

/** `rows` are the saved rows of the kitchen. A food that only a list knows gets an item of its own, `bought`, with the line's id.
 * `since`: from when on the meals are known. Of a row that is older, nobody can say how much is left. */
export function atHome({ rows, gone, bought, eaten, today, zone, since }: {
  rows: readonly PantryItem[]; gone: readonly Gone[]; bought: readonly Bought[]; eaten: readonly Eaten[]; today: string; zone?: string | null; since?: string;
}): HomeItem[] {
  const piles: Pile[] = rows.map((item) => {
    const from = time(item.confirmedAt), grams = item.confirmedGrams && since && from < time(since) ? null : item.confirmedGrams;
    return { item, cooked: cookedItem(item), from, grams, most: grams ?? 0, lines: [] };
  });
  const events: { at: number; run: () => void }[] = [], unsure: PantryItem[] = [];
  const pairs = new Map<string, boolean>();
  /** The meals of two weeks name the same few foods again and again. */
  const isFood = (held: string, name: string) => { const pair = `${held}\n${name}`, known = pairs.get(pair) ?? isShopFood(held, name); pairs.set(pair, known); return known; };
  const same = (name: string, cooked: boolean) => (pile: Pile) => pile.cooked === cooked && isFood(pile.item.name, name);
  for (const line of [...bought].sort((a, b) => time(a.at) - time(b.at))) {
    const at = time(line.at), cooked = cookedName(line.name), day = dateIn(line.at, zone);
    // What the person said about the food after this shop counts it already.
    if (gone.some((g) => time(g.at) >= at && cookedName(g.name) === cooked && isFood(g.name, line.name)) || rows.some((r) => time(r.confirmedAt) >= at && cookedItem(r) === cooked && isFood(r.name, line.name))) continue;
    const asItem: PantryItem = { id: line.id, userId: "", name: line.name, identity: line.identity, confirmedGrams: line.grams, confirmedAt: line.at, revision: line.revision, source: "manual", bought: true };
    const found = piles.filter(same(line.name, cooked)), pile = found.find((p) => weekKey(p.item.name) === weekKey(line.name)) ?? found[0];
    // The meals it was bought for are over. Then nobody knows if any is left.
    if (today > line.until || today > addDays(day, PANTRY_BOX_DAYS)) {
      if (pile) { pile.lines.push(line.id); events.push({ at, run: () => { pile.loose = "old"; } }); } else unsure.push(asItem);
      continue;
    }
    const add = (to: Pile) => () => {
      to.grams = to.grams === null || line.grams === null ? null : to.grams + line.grams;
      to.most = Math.max(to.most, to.grams ?? 0); to.unsure = false;
      if (to.loose) to.loose = "mixed";
    };
    if (!pile) { piles.push({ item: asItem, cooked, from: at, grams: line.grams, most: line.grams ?? 0, lines: [line.id], loose: unsure.some((i) => cookedItem(i) === cooked && isFood(i.name, line.name)) ? "mixed" : undefined }); continue; }
    pile.lines.push(line.id);
    pile.item = { ...pile.item, confirmedAt: time(pile.item.confirmedAt) > at ? pile.item.confirmedAt : line.at };
    events.push({ at, run: add(pile) });
  }
  for (const food of eaten) {
    const at = time(food.at), key = weekKey(food.name);
    events.push({ at, run: () => {
      let left = food.grams;
      // Cooked leftovers go first, then what was cooked from the raw food. The very same food goes before one of its family.
      const from = piles.filter((p) => p.from <= at && (food.cooked || !p.cooked) && isFood(p.item.name, food.name) && (p.grams === null || p.grams > 0))
        .sort((a, b) => Number(b.cooked) - Number(a.cooked) || Number(weekKey(b.item.name) === key) - Number(weekKey(a.item.name) === key));
      for (const pile of from) {
        // Some of it is gone, and nobody can say how much is left. When the last shop of it was long ago, it can be all of it.
        if (pile.loose || pile.grams === null || left === null) { pile.grams = null; pile.unsure = pile.loose === "old"; return; }
        const share = food.cooked && !pile.cooked ? food.share : 1, take = Math.min(pile.grams, left * share);
        pile.grams -= take; left -= take / share;
        if (pile.grams <= pile.most * CRUMBS) pile.grams = 0;
        if (left <= 0) return;
      }
    } });
  }
  for (const event of events.sort((a, b) => a.at - b.at)) event.run();
  const known = piles.map(({ item, lines, grams, most, unsure: lost }): HomeItem => (grams === 0 && most > 0 ? { ...item, lines, confirmedGrams: 0, unsure: true }
    : { ...item, lines, confirmedGrams: grams === null ? null : Math.round(grams * 10) / 10, ...(lost ? { unsure: true } : {}) }));
  const old = new Map<string, HomeItem>();
  // The newest shop of a food stands for the ones before it.
  for (const item of unsure) if (!piles.some(same(item.name, cookedItem(item)))) old.set(`${cookedItem(item)}:${weekKey(item.name)}`, { ...item, lines: [item.id], confirmedGrams: null, unsure: true });
  return [...known, ...old.values()].sort((a, b) => a.name.localeCompare(b.name, "en"));
}
