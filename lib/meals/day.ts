/** Plans one whole day of plates from rankPlates, preferring distinct non-adjacent anchors. Pure. */
import type { Food } from "@/lib/foods";
import type { CuisineRanking } from "@/lib/meals/cuisine";
import { clockMinutes, isUntimed, occasionAt, type Occasion, type OccasionOverrides } from "@/lib/meals/occasion";
import { byCode, foodKey, proteinKind } from "@/lib/meals/parts";
import { bestPerAnchor, byFocus, byScore, FIT_FIRST, rankPlates, type FocusRanking, type OpenRanking, type Plate, type Shortage } from "@/lib/meals/plate";
import { generationPool } from "@/lib/meals/pool";
import { hasTasteValues, type TasteValues } from "@/lib/meals/preference";
import { SUGGESTIONS_NEED_CONNECTION, type MealEvidence } from "@/lib/meals/snapshot";
import type { Macros, SlotId } from "@/lib/types";

export type DaySlot = { id: SlotId; target: Macros; clock?: string | null; occasion?: Occasion };
export type DayPlan = { plates: { slot: SlotId; plate: Plate }[]; shortages: { slot: SlotId; shortage: Shortage }[]; misses: { slot: SlotId; reason: string }[] };
export type QuickRanking = { maxMinutes: number; minutesOf: (foods: readonly Food[]) => number };
export type RankedSlot = { slot: DaySlot; plates: Plate[]; shortage: Shortage | null };
type Choice = Map<string, Plate>;
type PlateValue = (plate: Plate, repeat: boolean, alike?: boolean) => number;
/** What a second meal of the same kind of protein, a side the day used already, or a whole plate it had, still counts. */
const SAME_KIND = 0.8, SIDE_REPEAT = 0.75, SAME_PLATE = 0.5;

const SEARCH_LIMIT = 200_000;
const QUICK_FIT_WEIGHT = 1e9;
/** The score without the bonus that puts a fitting plate first in an open food world. */
const ownScore = (p: Plate) => (p.score > FIT_FIRST ? p.score - FIT_FIRST : p.score);
const scoreValue: PlateValue = (p, repeat, alike) => p.score * (repeat ? 0.5 : 1) - (alike && !repeat ? ownScore(p) * (1 - SAME_KIND) : 0);
const focusValue: PlateValue = (p, repeat, alike) => (p.fits ? 1e6 : 0) + (p.coverage ?? 0) * 1e4 + scoreValue(p, repeat, alike);

/** Says of a plate whether it fits and is quick to make. */
export function quickFit(quick: QuickRanking): (plate: Plate) => boolean {
  const seen = new Map<Plate, boolean>();
  return (p) => seen.get(p) ?? (seen.set(p, p.fits && quick.minutesOf(p.rows.map((r) => r.food)) <= quick.maxMinutes), seen.get(p)!);
}

const inClockOrder = (slots: readonly DaySlot[]) =>
  slots.some((s) => clockMinutes(s.clock) === null) ? [...slots]
    : slots.map((slot, index) => ({ slot, index })).sort((a, b) => (clockMinutes(a.slot.clock) ?? 0) - (clockMinutes(b.slot.clock) ?? 0) || a.index - b.index).map((r) => r.slot);

const plannable = (slots: readonly DaySlot[]) => inClockOrder(slots).filter((s) => s.target.kcal > 0 && s.target.protein > 0);

function search(choices: Choice[], value: PlateValue, empty: number): (string | null)[] {
  const options = choices.map((c) => [...c.keys()].sort());
  const best = choices.map((c) => Math.max(0, ...[...c.values()].map((p) => value(p, false))));
  let top = Number.NEGATIVE_INFINITY;
  let answer: (string | null)[] = choices.map(() => null);
  const picked: (string | null)[] = [];
  const uses = new Map<string, number>(), kinds = new Map<string, number>();
  const kindOf = choices.map((c) => new Map([...c].map(([key, p]) => [key, p.anchor ? proteinKind(p.anchor) : key])));
  const walk = (i: number, total: number) => {
    if (i === choices.length) { if (total > top + 1e-12) { top = total; answer = [...picked]; } return; }
    if (total + best.slice(i).reduce((s, v) => s + v, 0) <= top + 1e-12) return;
    for (const key of options[i]) {
      if (picked[i - 1] === key) continue;
      const used = uses.get(key) ?? 0;
      const kind = kindOf[i].get(key)!, alike = kinds.get(kind) ?? 0;
      picked[i] = key; uses.set(key, used + 1); kinds.set(kind, alike + 1);
      walk(i + 1, total + value(choices[i].get(key)!, used > 0, alike > 0));
      uses.set(key, used); kinds.set(kind, alike);
    }
    picked[i] = null;
    walk(i + 1, total + empty);
  };
  walk(0, 0);
  return answer;
}

// Hungarian distinct assignment with non-adjacent repeat fill for any remaining slot.
function assign(choices: Choice[], value: PlateValue): (string | null)[] {
  const keys = [...new Set(choices.flatMap((c) => [...c.keys()]))].sort();
  const rows = choices.length;
  const cols = Math.max(keys.length, rows);
  const u = new Array<number>(rows + 1).fill(0);
  const v = new Array<number>(cols + 1).fill(0);
  const match = new Array<number>(cols + 1).fill(0);
  const way = new Array<number>(cols + 1).fill(0);
  for (let r = 1; r <= rows; r += 1) {
    match[0] = r;
    let c0 = 0;
    const minv = new Array<number>(cols + 1).fill(Number.POSITIVE_INFINITY);
    const used = new Array<boolean>(cols + 1).fill(false);
    do {
      used[c0] = true;
      const r0 = match[c0];
      let delta = Number.POSITIVE_INFINITY;
      let c1 = 0;
      for (let c = 1; c <= cols; c += 1) {
        if (used[c]) continue;
        const p = c - 1 < keys.length ? choices[r0 - 1].get(keys[c - 1]) : undefined;
        const cur = (p ? -value(p, false) : 1) - u[r0] - v[c];
        if (cur < minv[c]) { minv[c] = cur; way[c] = c0; }
        if (minv[c] < delta) { delta = minv[c]; c1 = c; }
      }
      for (let c = 0; c <= cols; c += 1) if (used[c]) { u[match[c]] += delta; v[c] -= delta; } else minv[c] -= delta;
      c0 = c1;
    } while (match[c0] !== 0);
    do { const c1 = way[c0]; match[c0] = match[c1]; c0 = c1; } while (c0);
  }
  const answer: (string | null)[] = choices.map(() => null);
  for (let c = 1; c <= cols; c += 1) {
    const r = match[c] - 1;
    if (r >= 0 && c - 1 < keys.length && choices[r].has(keys[c - 1])) answer[r] = keys[c - 1];
  }
  choices.forEach((choice, slot) => {
    if (answer[slot] !== null) return;
    const ranked = [...choice.entries()].sort((a, b) => value(b[1], false) - value(a[1], false) || byCode(a[0], b[0]));
    answer[slot] = ranked.find(([k]) => answer[slot - 1] !== k && answer[slot + 1] !== k)?.[0] ?? null;
  });
  return answer;
}

const solve = (choices: Choice[], value: PlateValue, empty = -1) =>
  choices.reduce((p, c) => p * (c.size + 1), 1) > SEARCH_LIMIT ? assign(choices, value) : search(choices, value, empty);

function quickDay(usual: readonly (Plate | null)[], rankings: readonly { plates: Plate[] }[], isQuick: (p: Plate) => boolean, value: PlateValue) {
  const choices: Choice[] = rankings.map((r, i) => {
    const keyOf = (p: Plate) => p.anchorKey ?? `none:${i}:${p.key}`;
    const choice: Choice = new Map();
    for (const p of r.plates) if (isQuick(p) && !choice.has(keyOf(p))) choice.set(keyOf(p), p);
    const prev = usual[i];
    // A meal that is quick already stays as it is, with the sides the day gave it.
    if (prev && (isQuick(prev) || !choice.has(keyOf(prev)))) choice.set(keyOf(prev), prev);
    return choice;
  });
  if (choices.every((c, i) => [...c.values()].every((p) => p === usual[i]))) return [...usual];
  const keys = solve(choices, (p, repeat, alike) => (isQuick(p) ? QUICK_FIT_WEIGHT : 0) + value(p, repeat, alike), -QUICK_FIT_WEIGHT * (choices.length + 1));
  return choices.map((c, i) => (keys[i] === null ? usual[i] : c.get(keys[i]!)!));
}

/** The day's slots in clock order with every plate each one may have. `planDay` and the week planner share it. */
export function rankDay(
  date: string, slots: readonly DaySlot[], foods: readonly Food[] | Readonly<Record<string, Food>>,
  overrides?: OccasionOverrides, evidence?: MealEvidence, taste?: TasteValues,
  open?: OpenRanking, focus?: FocusRanking, cuisine?: CuisineRanking,
): RankedSlot[] {
  const pool = generationPool(foods);
  return plannable(slots).map((slot) => {
    const occasion = slot.occasion ?? occasionAt(slot.clock, { slot: slot.id, overrides });
    return { slot, ...rankPlates({
      date, slot: slot.id, occasion, untimed: isUntimed(occasion, slot.clock), target: slot.target, foods: pool,
      ...(evidence ? { evidence } : {}), ...(hasTasteValues(taste) ? { taste } : {}),
      ...(open ? { open, foodWorld: "open" as const } : {}), ...(focus ? { focus } : {}), ...(cuisine ? { cuisine } : {}),
    }) };
  });
}

export function planDay(
  date: string, slots: readonly DaySlot[], foods: readonly Food[] | Readonly<Record<string, Food>>,
  overrides?: OccasionOverrides, evidence?: MealEvidence | null, taste?: TasteValues,
  open?: OpenRanking, focus?: FocusRanking, cuisine?: CuisineRanking, quick?: QuickRanking,
): DayPlan {
  if (evidence === null) return { plates: [], misses: [], shortages: plannable(slots).map((s) => ({ slot: s.id, shortage: { missing: [], reason: SUGGESTIONS_NEED_CONNECTION } })) };
  const rankings = rankDay(date, slots, foods, overrides, evidence, taste, open, focus, cuisine);
  return layDay(rankings, pickDay(rankings, focus, quick));
}

/** One plate for each ranked slot, or null where no plate exists. */
export function pickDay(rankings: readonly RankedSlot[], focus?: FocusRanking, quick?: QuickRanking): (Plate | null)[] {
  const choices: Choice[] = rankings.map((r) => new Map(bestPerAnchor(r.plates).filter((p) => p.anchorKey !== null).map((p) => [p.anchorKey!, p])));
  const value = focus ? focusValue : scoreValue;
  const order = focus ? byFocus : byScore;
  const keys = solve(choices, value);
  const picked = choices.map((c, i) => (keys[i] !== null ? c.get(keys[i]!)! : [...c.values()].sort(order)[0] ?? rankings[i].plates.find((p) => p.anchorKey === null) ?? null));
  const usual = focus ? picked : varySides(picked, rankings);
  return quick ? quickDay(usual, rankings, quickFit(quick), value) : usual;
}

/** Each meal keeps its main food, its fit and its make-up, and its sides give way to ones the day has not used yet.
 * Only a meal that would be the same plate again may change its make-up, and it keeps its vegetable. */
function varySides(picked: readonly (Plate | null)[], rankings: readonly RankedSlot[]): (Plate | null)[] {
  const used = new Map<string, number>(), had = new Set<string>();
  const parts = (p: Plate) => p.rows.map((r) => r.part).join(), veg = (p: Plate) => p.rows.some((r) => r.part === "veg");
  const fresh = (p: Plate) => ownScore(p) * (had.has(p.key) ? SAME_PLATE : 1)
    * p.rows.reduce((f, r) => (r.part === "anchor" ? f : f * SIDE_REPEAT ** (used.get(foodKey(r.food)) ?? 0)), 1);
  return picked.map((plate, i) => {
    if (!plate) return null;
    const again = had.has(plate.key);
    let best = plate, top = fresh(plate);
    for (const p of rankings[i].plates) {
      if (p.anchorKey !== plate.anchorKey || p.fits !== plate.fits || !(parts(p) === parts(plate) || (again && veg(p) === veg(plate)))) continue;
      const value = fresh(p);
      if (value > top + 1e-12) { best = p; top = value; }
    }
    had.add(best.key);
    for (const r of best.rows) used.set(foodKey(r.food), (used.get(foodKey(r.food)) ?? 0) + 1);
    return best;
  });
}

export function layDay(rankings: readonly RankedSlot[], plates: readonly (Plate | null)[]): DayPlan {
  const plan: DayPlan = { plates: [], shortages: [], misses: [] };
  rankings.forEach(({ slot }, i) => {
    const plate = plates[i];
    if (!plate) { plan.shortages.push({ slot: slot.id, shortage: rankings[i].shortage ?? { missing: ["anchor"], reason: "No plate fits this meal inside usual portions" } }); return; }
    plan.plates.push({ slot: slot.id, plate });
    if (!plate.fits) plan.misses.push({ slot: slot.id, reason: plate.macros.protein < slot.target.protein * 0.9 ? "These foods can’t reach this meal’s protein in usual portions" : "These foods can’t match this meal’s calories in usual portions" });
  });
  return plan;
}
