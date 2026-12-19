/** Plans one whole day of plates from rankPlates, preferring distinct non-adjacent anchors. Pure. */
import type { Food } from "@/lib/foods";
import type { CuisineRanking } from "@/lib/meals/cuisine";
import { clockMinutes, isUntimed, occasionAt, type Occasion, type OccasionOverrides } from "@/lib/meals/occasion";
import { byCode } from "@/lib/meals/parts";
import { bestPerAnchor, byFocus, byScore, rankPlates, type FocusRanking, type OpenRanking, type Plate, type Shortage } from "@/lib/meals/plate";
import { generationPool } from "@/lib/meals/pool";
import { hasTasteValues, type TasteValues } from "@/lib/meals/preference";
import { SUGGESTIONS_NEED_CONNECTION, type MealEvidence } from "@/lib/meals/snapshot";
import type { Macros, SlotId } from "@/lib/types";

export type DaySlot = { id: SlotId; target: Macros; clock?: string | null; occasion?: Occasion };
export type DayPlan = { plates: { slot: SlotId; plate: Plate }[]; shortages: { slot: SlotId; shortage: Shortage }[]; misses: { slot: SlotId; reason: string }[] };
export type QuickRanking = { maxMinutes: number; minutesOf: (foods: readonly Food[]) => number };
type Choice = Map<string, Plate>;
type PlateValue = (plate: Plate, repeat: boolean) => number;

const SEARCH_LIMIT = 200_000;
const QUICK_FIT_WEIGHT = 1e9;
const scoreValue: PlateValue = (p, repeat) => p.score * (repeat ? 0.5 : 1);
const focusValue: PlateValue = (p, repeat) => (p.fits ? 1e6 : 0) + (p.coverage ?? 0) * 1e4 + scoreValue(p, repeat);

function quickFit(quick: QuickRanking): (plate: Plate) => boolean {
  const seen = new Map<Plate, boolean>();
  return (p) => seen.get(p) ?? (seen.set(p, p.fits && quick.minutesOf(p.rows.map((r) => r.food)) <= quick.maxMinutes), seen.get(p)!);
}

const inClockOrder = (slots: readonly DaySlot[]) =>
  slots.some((s) => clockMinutes(s.clock) === null) ? [...slots]
    : slots.map((slot, index) => ({ slot, index })).sort((a, b) => (clockMinutes(a.slot.clock) ?? 0) - (clockMinutes(b.slot.clock) ?? 0) || a.index - b.index).map((r) => r.slot);

function search(choices: Choice[], value: PlateValue, empty: number): (string | null)[] {
  const options = choices.map((c) => [...c.keys()].sort());
  const best = choices.map((c) => Math.max(0, ...[...c.values()].map((p) => value(p, false))));
  let top = Number.NEGATIVE_INFINITY;
  let answer: (string | null)[] = choices.map(() => null);
  const picked: (string | null)[] = [];
  const uses = new Map<string, number>();
  const walk = (i: number, total: number) => {
    if (i === choices.length) { if (total > top + 1e-12) { top = total; answer = [...picked]; } return; }
    if (total + best.slice(i).reduce((s, v) => s + v, 0) <= top + 1e-12) return;
    for (const key of options[i]) {
      if (picked[i - 1] === key) continue;
      const used = uses.get(key) ?? 0;
      picked[i] = key; uses.set(key, used + 1);
      walk(i + 1, total + value(choices[i].get(key)!, used > 0));
      uses.set(key, used);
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
    if (prev && !choice.has(keyOf(prev))) choice.set(keyOf(prev), prev);
    return choice;
  });
  if (choices.every((c, i) => [...c.values()].every((p) => p === usual[i]))) return [...usual];
  const keys = solve(choices, (p, repeat) => (isQuick(p) ? QUICK_FIT_WEIGHT : 0) + value(p, repeat), -QUICK_FIT_WEIGHT * (choices.length + 1));
  return choices.map((c, i) => (keys[i] === null ? usual[i] : c.get(keys[i]!)!));
}

export function planDay(
  date: string, slots: readonly DaySlot[], foods: readonly Food[] | Readonly<Record<string, Food>>,
  overrides?: OccasionOverrides, evidence?: MealEvidence | null, taste?: TasteValues,
  open?: OpenRanking, focus?: FocusRanking, cuisine?: CuisineRanking, quick?: QuickRanking,
): DayPlan {
  const ordered = inClockOrder(slots).filter((s) => s.target.kcal > 0 && s.target.protein > 0);
  if (!ordered.length) return { plates: [], shortages: [], misses: [] };
  if (evidence === null) return { plates: [], misses: [], shortages: ordered.map((s) => ({ slot: s.id, shortage: { missing: [], reason: SUGGESTIONS_NEED_CONNECTION } })) };
  const pool = generationPool(foods);
  const rankings = ordered.map((slot) => {
    const occasion = slot.occasion ?? occasionAt(slot.clock, { slot: slot.id, overrides });
    return rankPlates({
      date, slot: slot.id, occasion, untimed: isUntimed(occasion, slot.clock), target: slot.target, foods: pool,
      ...(evidence ? { evidence } : {}), ...(hasTasteValues(taste) ? { taste } : {}),
      ...(open ? { open, foodWorld: "open" as const } : {}), ...(focus ? { focus } : {}), ...(cuisine ? { cuisine } : {}),
    });
  });
  const choices: Choice[] = rankings.map((r) => new Map(bestPerAnchor(r.plates).filter((p) => p.anchorKey !== null).map((p) => [p.anchorKey!, p])));
  const value = focus ? focusValue : scoreValue;
  const order = focus ? byFocus : byScore;
  const keys = solve(choices, value);
  const picked = choices.map((c, i) => (keys[i] !== null ? c.get(keys[i]!)! : [...c.values()].sort(order)[0] ?? rankings[i].plates.find((p) => p.anchorKey === null) ?? null));
  const final = quick ? quickDay(picked, rankings, quickFit(quick), value) : picked;
  const plan: DayPlan = { plates: [], shortages: [], misses: [] };
  ordered.forEach((slot, i) => {
    const plate = final[i];
    if (!plate) { plan.shortages.push({ slot: slot.id, shortage: rankings[i].shortage ?? { missing: ["anchor"], reason: "No plate fits this meal inside usual portions" } }); return; }
    plan.plates.push({ slot: slot.id, plate });
    if (!plate.fits) plan.misses.push({ slot: slot.id, reason: plate.macros.protein < slot.target.protein * 0.9 ? "These foods can’t reach this meal’s protein in usual portions" : "These foods can’t match this meal’s calories in usual portions" });
  });
  return plan;
}
