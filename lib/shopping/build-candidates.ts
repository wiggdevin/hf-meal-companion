import { baseFoodName } from "@/lib/foods/base-name";
import { isPlainTapWater } from "@/lib/shopping/purchase-form";
import type { RuleMark } from "@/lib/types";

export type CandidateSource = "favored" | "starred" | "eaten" | "meal" | "recipe";
export type CandidateInput = { name: string; source: CandidateSource; ruleMark?: RuleMark | null };
export type BuildCandidate = { id: string; name: string; key: string; sources: CandidateSource[]; ruleMark: RuleMark | null };
export type BuildCandidates = { candidates: BuildCandidate[]; leftOutByRules: number; total: number };
export const DECK_CAP = 30;
const SOURCE_ORDER: CandidateSource[] = ["favored", "starred", "eaten", "meal", "recipe"];
export const SOURCE_LABEL: Record<CandidateSource, string> = {
  favored: "Favorite", starred: "Starred", eaten: "Eaten often", meal: "From a saved meal", recipe: "From a saved recipe",
};
export const candidateKey = (name: string) => baseFoodName(name);
export const sourceLabel = (candidate: Pick<BuildCandidate, "sources">) => {
  const first = SOURCE_ORDER.find((s) => candidate.sources.includes(s));
  return first ? SOURCE_LABEL[first] : "";
};
const worse = (a: RuleMark | null, b: RuleMark | null) =>
  a?.verdict === "blocked" ? a : b?.verdict === "blocked" ? b : a ?? b;

export function buildCandidates(input: {
  sources: readonly CandidateInput[]; avoid: readonly string[]; pantry: readonly string[]; listed: readonly string[]; cap?: number;
}): BuildCandidates {
  const keys = (names: readonly string[]) => new Set(names.map(candidateKey).filter(Boolean));
  const avoid = keys(input.avoid);
  const have = keys([...input.pantry, ...input.listed]);
  const rank = (s: CandidateSource) => SOURCE_ORDER.indexOf(s);
  const ordered = input.sources.map((row, index) => ({ row, index }))
    .sort((a, b) => rank(a.row.source) - rank(b.row.source) || a.index - b.index).map(({ row }) => row);
  const merged = new Map<string, { name: string; sources: CandidateSource[]; ruleMark: RuleMark | null }>();
  for (const row of ordered) {
    const name = row.name.trim().replace(/\s+/g, " ");
    const key = isPlainTapWater(name) ? "" : candidateKey(name);
    if (!key) continue;
    const mark = row.ruleMark ?? null;
    const prior = merged.get(key);
    if (prior) { if (!prior.sources.includes(row.source)) prior.sources.push(row.source); prior.ruleMark = worse(prior.ruleMark, mark); }
    else merged.set(key, { name, sources: [row.source], ruleMark: mark });
  }
  let leftOutByRules = 0;
  const offerable: Omit<BuildCandidate, "id">[] = [];
  for (const [key, row] of merged) {
    if (avoid.has(key) || have.has(key)) continue;
    if (row.ruleMark?.verdict === "blocked") { leftOutByRules += 1; continue; }
    offerable.push({ key, name: row.name, sources: row.sources, ruleMark: row.ruleMark });
  }
  return {
    candidates: offerable.slice(0, input.cap ?? DECK_CAP).map((row, i) => ({ id: `c${i + 1}`, ...row })),
    leftOutByRules, total: offerable.length,
  };
}
