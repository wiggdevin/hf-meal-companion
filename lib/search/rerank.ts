/** Optional post-RPC typo fold and dish-marker demotion (`CATALOG_SEARCH_RERANK=1`). */
export const TYPO_FOLD_SIMILARITY = 0.6;
export const DISH_MARKER_PENALTY = 0.1;
export const DISH_MARKER_MAX_TOKENS = 2;
const FOLD_MIN_LENGTH = 4;

export const DISH_MARKERS: ReadonlySet<string> = new Set([
  "babyfood", "bagel", "bar", "battered", "biscuit", "bread", "breaded", "brownie", "bun", "burger", "burrito", "cake", "candy", "casserole", "cheeseburger", "chip", "chowder", "cobbler",
  "cookie", "crepe", "croissant", "cupcake", "curry", "custard", "danish", "dip", "donut", "doughnut", "dressing", "dumpling", "enchilada", "fritter", "fry", "frittata", "gravy",
  "hamburger", "jam", "jelly", "juice", "lasagna", "milkshake", "muffin", "nacho", "nugget", "omelet", "omelette", "pancake", "pastry", "pie", "pizza", "pudding", "quesadilla", "quiche",
  "roll", "salad", "sandwich", "sauce", "shake", "smoothie", "souffle", "soup", "spread", "stew", "sushi", "taco", "turnover", "waffle",
]);
export const searchWords = (text: string) => (text ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const forms = (w: string) => [
  w, ...(w.length > 4 && w.endsWith("ies") ? [`${w.slice(0, -3)}y`] : []),
  ...(w.length > 4 && w.endsWith("es") ? [w.slice(0, -2)] : []), ...(w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? [w.slice(0, -1)] : []),
];
const trigrams = (word: string) => { const p = `  ${word} `, s = new Set<string>(); for (let i = 0; i + 3 <= p.length; i += 1) s.add(p.slice(i, i + 3)); return s; };
export function trigramSimilarity(a: string, b: string): number {
  const ta = trigrams(a), tb = trigrams(b);
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared += 1;
  return ta.size + tb.size - shared ? shared / (ta.size + tb.size - shared) : 0;
}
export function foldTypos(raw: string, descriptions: readonly string[]): string | null {
  const vocab = new Set<string>();
  for (const d of descriptions) for (const w of searchWords(d)) if (w.length >= 3 && !/\d/.test(w)) vocab.add(w);
  const replacements = new Map<string, string>();
  for (const word of searchWords(raw)) {
    if (word.length < FOLD_MIN_LENGTH || /\d/.test(word) || vocab.has(word)) continue;
    let best: { word: string; sim: number } | null = null;
    for (const c of vocab) {
      if (forms(word).includes(c) || forms(c).includes(word)) continue;
      const sim = trigramSimilarity(word, c);
      if (sim >= TYPO_FOLD_SIMILARITY && (!best || sim > best.sim || (sim === best.sim && c < best.word))) best = { word: c, sim };
    }
    if (best && best.word !== word) replacements.set(word, best.word);
  }
  return replacements.size ? raw.replace(/[\p{L}\p{M}\p{N}]+/gu, (m) => { const w = searchWords(m); return w.length === 1 ? replacements.get(w[0]) ?? m : m; }) : null;
}
export function isUnaskedDish(raw: string, description: string): boolean {
  const asked = new Set(searchWords(raw).flatMap(forms));
  return searchWords((description ?? "").split(",")[0]).some((w) => { const fs = forms(w); return fs.some((f) => DISH_MARKERS.has(f)) && !fs.some((f) => asked.has(f)); });
}
type Scored = { description: string; score: number | string };
export const penalizeDishes = <T extends Scored>(raw: string, rows: readonly T[]): T[] => {
  const tokens = searchWords(raw);
  if (!tokens.length || tokens.length > DISH_MARKER_MAX_TOKENS) return [...rows];
  return rows.map((row, index) => ({ row, index, adjusted: Number(row.score) - (isUnaskedDish(raw, row.description) ? DISH_MARKER_PENALTY : 0) }))
    .sort((a, b) => b.adjusted - a.adjusted || a.index - b.index).map((x) => x.row);
};
export const searchRerankEnabled = (env: Record<string, string | undefined> = process.env) => env.CATALOG_SEARCH_RERANK === "1";
export async function rerankedSearch<T extends Scored>(raw: string, run: (q: string) => Promise<T[]>, enabled: boolean): Promise<{ rows: T[]; query: string }> {
  const first = await run(raw);
  if (!enabled) return { rows: first, query: raw };
  const folded = foldTypos(raw, first.map((r) => r.description));
  const second = folded !== null ? await run(folded) : [];
  const query = second.length ? folded! : raw, rows = second.length ? second : first;
  return { rows: penalizeDishes(query, rows), query };
}
