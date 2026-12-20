/** Substitute graph `ctx` term: PPMI cosine similarity over FNDDS 2021-2023 recipe co-ingredients. */
import { add, roundTo } from "@/scripts/priors/artifact-io";
import type { Expansion } from "@/scripts/priors/crosswalk";
export const MIN_SHARE = 0.01, MIN_DISHES = 3;
export type Context = { ctx: (a: string, b: string) => number; dishes: number; foods: number };
export function buildContext(codes: readonly string[], expand: (code: string) => Expansion): Context {
  const dishes = [...codes].sort()
    .map((c) => [...expand(c).shares].filter(([, s]) => s >= MIN_SHARE).map(([k]) => k).sort())
    .filter((keys) => keys.length >= 2);
  const count = new Map<string, number>(), co = new Map<string, Map<string, number>>();
  for (const keys of dishes) for (const k of keys) {
    add(count, k, 1);
    const row = co.get(k) ?? new Map<string, number>();
    for (const o of keys) if (o !== k) add(row, o, 1);
    co.set(k, row);
  }
  const total = dishes.length, vectors = new Map<string, Map<string, number>>();
  for (const [k, row] of [...co].sort(([a], [b]) => a.localeCompare(b))) {
    if ((count.get(k) ?? 0) < MIN_DISHES) continue;
    const vec = new Map<string, number>();
    for (const [o, both] of [...row].sort(([a], [b]) => a.localeCompare(b))) {
      const pmi = Math.log((both * total) / ((count.get(k) ?? 1) * (count.get(o) ?? 1)));
      if (pmi > 0) vec.set(o, pmi);
    }
    vectors.set(k, vec);
  }
  const ctx = (a: string, b: string): number => {
    const va = vectors.get(a), vb = vectors.get(b);
    if (!va || !vb || a === b) return 0;
    let dot = 0, na = 0, nb = 0;
    for (const [k, v] of va) if (k !== a && k !== b) { na += v * v; dot += v * (vb.get(k) ?? 0); }
    for (const [k, v] of vb) if (k !== a && k !== b) nb += v * v;
    return na && nb ? roundTo(Math.max(0, dot / Math.sqrt(na * nb)), 3) : 0;
  };
  return { ctx, dishes: total, foods: vectors.size };
}
