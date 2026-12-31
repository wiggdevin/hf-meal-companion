/** Scores a week of plates and searches for a better one. Knows only numbers: `week.ts` makes them from plates. Pure. */

/** One plate a meal may have. `loss` is what its plate score gives up against the best plate of that meal, in whole points. */
export type WeekOption = { main: number; plate: number; foods: readonly number[]; fits: boolean; loss: number };
/** `start` is the option the day planner picked. */
export type WeekMeal = { options: readonly WeekOption[]; start: number };
export type WeekProblem = {
  meals: readonly WeekMeal[];
  /** Two meals that should not share a main food, and still less be the same plate: any two of one day, or the same slot on back-to-back days. */
  apart: readonly (readonly [number, number])[];
  mains: number; maxPerMain: number;
  /** Per food: fresh produce, and already at home. */
  fresh: readonly boolean[]; atHome: readonly boolean[];
};
/** The goals in their order. Less is better in each. */
export type WeekCost = {
  repeats: number;
  /** Meals whose plate misses the target. The caller never offers a miss where the day planner fits. */
  misses: number;
  /** Different foods to buy, plus one for each fresh one that only one meal uses. */
  shopping: number;
  unusedAtHome: number; loss: number;
};
export type WeekWeights = Record<keyof WeekCost, number>;

// While it anneals the goals weigh near each other, so the search can cross a repeat to reach a shorter list.
const LOOSE: WeekWeights = { repeats: 5, misses: 3, shopping: 1, unusedAtHome: 0.2, loss: 0.0002 };
/** Every third run holds the goals closer to their order: better where few plates are left to choose from. */
const NEAR_EXACT: WeekWeights = { repeats: 12, misses: 6, shopping: 1, unusedAtHome: 0.3, loss: 0.001 };
/** What a food costs beside its price in the goals, shared by its uses: meals move to foods that others use, until one is not needed. */
const PULL = 2;
const HOT = 1.5, COLD = 0.08, STEPS = 30_000, RUNS = 12, ROUNDS = 100, SEED = 20_261_228;

/** How much two meals that should differ are alike: 1 for the same main food, and 1 more for the very same plate. */
const alike = (a: WeekOption, b: WeekOption) => Number(a.main >= 0 && a.main === b.main) + Number(a.plate >= 0 && a.plate === b.plate);

/** Foods at home that some plate of the week could use. */
const usableAtHome = ({ meals, atHome }: WeekProblem) =>
  new Set(meals.flatMap((m) => m.options.flatMap((o) => o.foods.filter((f) => atHome[f]))));

/** One point of a goal weighs more than everything the goals after it can add up to in this week. */
export function weekWeights({ meals, fresh, atHome }: WeekProblem): WeekWeights {
  const most = meals.reduce((sum, m) => sum + m.options.reduce((top, o) => Math.max(top, o.loss), 0), 0);
  const unusedAtHome = most + 1;
  const shopping = unusedAtHome * (atHome.filter(Boolean).length + 1);
  const misses = shopping * (fresh.length + fresh.filter(Boolean).length + 1);
  return { loss: 1, unusedAtHome, shopping, misses, repeats: misses * (meals.length + 1) };
}
export const weekTotal = (cost: WeekCost, w: WeekWeights) =>
  cost.repeats * w.repeats + cost.misses * w.misses + cost.shopping * w.shopping + cost.unusedAtHome * w.unusedAtHome + cost.loss;

export function weekCost(problem: WeekProblem, picks: readonly number[]): WeekCost {
  const { meals, apart, mains, maxPerMain, fresh, atHome } = problem;
  const chosen = picks.map((p, i) => meals[i].options[p]);
  const mainUses = new Array<number>(mains).fill(0), foodUses = new Array<number>(fresh.length).fill(0);
  for (const o of chosen) { if (o.main >= 0) mainUses[o.main] += 1; for (const f of o.foods) foodUses[f] += 1; }
  return {
    repeats: mainUses.reduce((sum, n) => sum + Math.max(0, n - maxPerMain), 0)
      + apart.reduce((sum, [a, b]) => sum + alike(chosen[a], chosen[b]), 0),
    misses: chosen.filter((o) => !o.fits).length,
    shopping: foodUses.reduce((sum, n, f) => sum + (atHome[f] || n === 0 ? 0 : fresh[f] && n === 1 ? 2 : 1), 0),
    unusedAtHome: [...usableAtHome(problem)].filter((f) => foodUses[f] === 0).length,
    loss: chosen.reduce((sum, o) => sum + o.loss, 0),
  };
}

function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Anneals from the day planner's week with a fixed seed and step count, then settles by the exact goals: the same week in gives the same week out. */
export function searchWeek(problem: WeekProblem): number[] {
  const { meals, mains, maxPerMain, fresh, atHome } = problem;
  const start = meals.map((m) => m.start);
  const open = meals.flatMap((m, i) => (m.options.length > 1 ? [i] : []));
  if (!open.length) return start;
  const exact = weekWeights(problem), next = random(SEED);
  const near = meals.map((_, i) => problem.apart.flatMap(([a, b]) => (a === i ? [b] : b === i ? [a] : [])));
  const mainUses = new Array<number>(mains).fill(0), foodUses = new Array<number>(fresh.length).fill(0);
  const picks = [...start];

  const count = (o: WeekOption, by: 1 | -1) => {
    if (o.main >= 0) mainUses[o.main] += by;
    for (const f of o.foods) foodUses[f] += by;
  };
  const put = (i: number, p: number) => { count(meals[i].options[p], 1); picks[i] = p; };
  const take = (i: number) => count(meals[i].options[picks[i]], -1);
  /** What an option adds to the week while its own meal is taken out. */
  const adds = (i: number, o: WeekOption, w: WeekWeights, pull = 0) => {
    let sum = o.loss * w.loss + (o.fits ? 0 : w.misses);
    if (o.main >= 0 && mainUses[o.main] >= maxPerMain) sum += w.repeats;
    for (const j of near[i]) sum += w.repeats * alike(o, meals[j].options[picks[j]]);
    for (const f of o.foods) {
      const uses = foodUses[f];
      if (atHome[f]) sum -= uses === 0 ? w.unusedAtHome : 0;
      else if (uses === 0) sum += fresh[f] ? 2 * w.shopping : w.shopping;
      // The second meal with a fresh food takes back the extra point of the first.
      else if (uses === 1 && fresh[f]) sum -= w.shopping;
      if (pull > 0 && !atHome[f]) sum += pull / (uses + 1);
    }
    return sum;
  };
  /** Gives a meal its best plate as the week stands. With `not`, one without that food, when there is one. */
  const improve = (i: number, not = -1): boolean => {
    const { options } = meals[i], before = picks[i], barred = not >= 0 && options[before].foods.includes(not);
    take(i);
    let best = before, least = barred ? Number.POSITIVE_INFINITY : adds(i, options[before], exact);
    options.forEach((o, p) => {
      if (not >= 0 && o.foods.includes(not)) return;
      const cost = adds(i, o, exact);
      if (cost < least) { best = p; least = cost; }
    });
    put(i, best);
    return best !== before;
  };
  const settle = () => { for (let round = 0; round < ROUNDS && open.map((i) => improve(i)).some(Boolean); round += 1); };
  const total = () => weekTotal(weekCost(problem, picks), exact);
  const back = (to: readonly number[]) => { for (const i of open) if (picks[i] !== to[i]) { take(i); put(i, to[i]); } };
  /** Tries the week without each of its foods: no single swap saves a food that two meals use. */
  const drop = () => {
    let now = total();
    for (let moved = true; moved;) {
      moved = false;
      for (let f = 0; f < foodUses.length; f += 1) {
        if (foodUses[f] === 0 || atHome[f]) continue;
        const kept = [...picks];
        for (const i of open) improve(i, f);
        settle();
        const then = total();
        if (then < now) { now = then; moved = true; } else back(kept);
      }
    }
    return now;
  };

  start.forEach((p, i) => put(i, p));
  settle();
  let bestTotal = drop(), best = [...picks];
  for (let run = 0; run < RUNS; run += 1) {
    const [loose, pull] = run % 3 < 2 ? [LOOSE, PULL] : [NEAR_EXACT, 0];
    for (let step = 0; step < STEPS; step += 1) {
      const heat = HOT * (COLD / HOT) ** (step / STEPS);
      const i = open[Math.floor(next() * open.length)], { options } = meals[i], before = picks[i];
      const p = Math.floor(next() * options.length);
      if (p === before) continue;
      take(i);
      const worse = adds(i, options[p], loose, pull) - adds(i, options[before], loose, pull);
      put(i, worse <= 0 || next() < Math.exp(-worse / heat) ? p : before);
    }
    settle();
    const now = drop();
    if (now < bestTotal) { best = [...picks]; bestTotal = now; }
  }
  return best;
}
