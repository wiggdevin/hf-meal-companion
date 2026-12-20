/** Eaten history (H), choice events (Q) and independent episodes (M) for taste-1. Pure. */
import { DAY_MS, dayNumber, round4, windowStartDate } from "@/lib/meals/history";
import { byCode } from "@/lib/meals/parts";
import { countableIdentity, type TasteIdentity, type TasteMatch } from "@/lib/meals/taste-identity";

export const TASTE_VERSION = "taste-1";
export const TASTE_WINDOW_DAYS = 180;
export const H_HALF_LIFE_DAYS = 45;
export const M_HALF_LIFE_DAYS = 90;
export const M_DAILY_CAP = 4;
export const MIN_GRAMS = 10;
export type TasteSource = "log" | "recipe" | "tick" | "mixed_dish";
export const TASTE_SOURCES: readonly TasteSource[] = ["log", "recipe", "tick", "mixed_dish"];
export type ChoiceKind = "swap_pick" | "plan_add" | "shopping_manual";
export const CHOICE_KINDS: readonly ChoiceKind[] = ["swap_pick", "plan_add", "shopping_manual"];
export type EatenItem = { localDate: string; slot: string; source: TasteSource; identity: TasteIdentity; grams: number | null; estimated?: boolean };
export type ChoiceEvent = { localDate: string; kind: ChoiceKind; identity: TasteIdentity };
export type TasteProvenance = { match: TasteMatch; estimated: boolean; sources: Record<TasteSource, number>; collapsed: number; choices: Record<ChoiceKind, number> };
type IdentityTaste = { key: string; name: string; h: number; q: number; days180: number; episodes: number; lastOn: string | null; provenance: TasteProvenance };
export type TasteResult = { version: typeof TASTE_VERSION; today: string; windowStart: string; m: number; episodes: number; identities: IdentityTaste[] };
type Acc = {
  identity: TasteIdentity; nameDate: string; best: Map<number, { weight: number; estimated: boolean }>;
  episodes: Set<string>; sources: Record<TasteSource, Set<string>>; collapsed: number; q: number; choices: Record<ChoiceKind, number>;
};

export const tasteWindowStart = (today: string) => windowStartDate(today, TASTE_WINDOW_DAYS);
const matchWeight = (id: TasteIdentity, est = false) => (id.match === "universe" ? 1 : 0.5) * (est ? 0.5 : 1);
const SOURCE_ORDER: Record<TasteSource, number> = { recipe: 0, tick: 1, log: 2, mixed_dish: 3 };
const itemOrder = (i: EatenItem) => [i.localDate, i.slot, SOURCE_ORDER[i.source], i.identity.key, i.estimated ? 1 : 0, String(i.grams ?? -1).padStart(12, "0")].join("\u0000");

export const mixedDishItems = (dish: Omit<EatenItem, "source" | "estimated">, inputs: readonly { identity: TasteIdentity; gramsPerGram: number }[] | undefined): EatenItem[] =>
  !inputs?.length ? [{ ...dish, source: "mixed_dish" }]
    : inputs.map((x) => ({ ...dish, source: "mixed_dish" as const, identity: x.identity, estimated: true, grams: dish.grams === null ? null : dish.grams * x.gramsPerGram }));

function rename(acc: Acc, identity: TasteIdentity, date: string): void {
  if (date > acc.nameDate || (date === acc.nameDate && identity.name < acc.identity.name)) {
    acc.identity = { ...acc.identity, name: identity.name }; acc.nameDate = date;
  }
}

export function tasteProfile(input: { today: string; items: readonly EatenItem[]; choices: readonly ChoiceEvent[]; admitted: ReadonlySet<string> }): TasteResult {
  const end = dayNumber(input.today);
  const inWindow = (day: number) => Number.isFinite(day) && day <= end && day > end - TASTE_WINDOW_DAYS;
  const accs = new Map<string, Acc>();
  const accFor = (identity: TasteIdentity) => {
    const hit = accs.get(identity.key) ?? {
      identity, nameDate: "", best: new Map(), episodes: new Set(),
      sources: { log: new Set(), recipe: new Set(), tick: new Set(), mixed_dish: new Set() },
      collapsed: 0, q: 0, choices: { swap_pick: 0, plan_add: 0, shopping_manual: 0 },
    };
    accs.set(identity.key, hit); return hit;
  };
  const seenInEpisode = new Set<string>();
  const episodeDays = new Map<string, number>();

  for (const item of [...input.items].sort((a, b) => byCode(itemOrder(a), itemOrder(b)))) {
    const day = dayNumber(item.localDate);
    if (!inWindow(day) || !input.admitted.has(item.identity.key) || !countableIdentity(item.identity)) continue;
    if (item.grams !== null && !(Number.isFinite(item.grams) && item.grams >= MIN_GRAMS)) continue;
    const episode = `${item.localDate}\u0000${item.slot}`;
    episodeDays.set(episode, day);
    const acc = accFor(item.identity);
    rename(acc, item.identity, item.localDate);
    acc.episodes.add(episode); acc.sources[item.source].add(episode);
    const once = `${episode}\u0000${item.identity.key}`;
    if (seenInEpisode.has(once)) acc.collapsed += 1; else seenInEpisode.add(once);
    const estimated = item.estimated === true;
    const weight = matchWeight(item.identity, estimated);
    const best = acc.best.get(day);
    if (!best || weight > best.weight || (weight === best.weight && best.estimated && !estimated)) acc.best.set(day, { weight, estimated });
  }
  for (const choice of input.choices) {
    const day = dayNumber(choice.localDate);
    if (!inWindow(day) || !input.admitted.has(choice.identity.key) || !countableIdentity(choice.identity)) continue;
    const acc = accFor(choice.identity);
    if (!acc.nameDate) rename(acc, choice.identity, choice.localDate);
    acc.q += matchWeight(choice.identity); acc.choices[choice.kind] += 1;
  }

  const perDay = new Map<number, number>();
  for (const day of episodeDays.values()) perDay.set(day, (perDay.get(day) ?? 0) + 1);
  let m = 0; let episodes = 0;
  for (const [day, count] of perDay) {
    const capped = Math.min(count, M_DAILY_CAP);
    episodes += capped; m += capped * 0.5 ** ((end - day) / M_HALF_LIFE_DAYS);
  }
  const identities = [...accs.values()].map((acc): IdentityTaste => {
    const days = [...acc.best.keys()];
    const h = days.reduce((s, d) => s + (acc.best.get(d)?.weight ?? 0) * 0.5 ** ((end - d) / H_HALF_LIFE_DAYS), 0);
    const last = days.length ? Math.max(...days) : null;
    return {
      key: acc.identity.key, name: acc.identity.name, h: round4(h), q: round4(acc.q), days180: days.length, episodes: acc.episodes.size,
      lastOn: last === null ? null : new Date(last * DAY_MS).toISOString().slice(0, 10),
      provenance: {
        match: acc.identity.match, estimated: days.some((d) => acc.best.get(d)?.estimated === true),
        sources: { log: acc.sources.log.size, recipe: acc.sources.recipe.size, tick: acc.sources.tick.size, mixed_dish: acc.sources.mixed_dish.size },
        collapsed: acc.collapsed, choices: { ...acc.choices },
      },
    };
  }).sort((a, b) => b.h - a.h || b.q - a.q || byCode(a.key, b.key));
  return { version: TASTE_VERSION, today: input.today, windowStart: tasteWindowStart(input.today), m: round4(m), episodes, identities };
}
