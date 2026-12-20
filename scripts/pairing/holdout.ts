/** Blinded human pair-holdout CSV template and strict human-only loader. */
import { readFileSync } from "node:fs";
import { CUISINES, type CuisineKey } from "@/lib/foods/universe/vocabulary";
import { parseCsv } from "@/scripts/priors/csv";
import type { HoldoutPair } from "@/scripts/pairing/pairs";

export const HOLDOUT_CSV = "docs/pairing/holdout-pairs.csv";
export const HOLDOUT_HEADER = ["pair_id", "cuisine", "occasion", "anchor", "side", "label", "labeller", "note"] as const;
export const MIN_LABELLED = 400, MIN_PER_CUISINE = 25;
export const MODEL_LABELLER = new RegExp(`\\b(${[
  "jev|typesafe|system ?one|gpt[- ]?\\d*|openai|claude|anthropic|gemini|grok|llama|deepseek|kimi|mistral",
  "model|llm|ai|bot|auto(mated)?|script",
].join("|")})\\b`, "i");
export type HumanLabel = { id: string; cuisine: CuisineKey; label: 0 | 1; labeller: string };
export type HoldoutLoad = { labels: HumanLabel[]; unsure: number; blank: number; issues: string[] };
const quote = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
export const holdoutTemplate = (pairs: readonly HoldoutPair[]): string => [
  HOLDOUT_HEADER.join(","),
  ...pairs.map((p) => [p.id, p.cuisine, p.occasion, p.anchorName, p.sideName, "", "", ""].map(quote).join(",")),
].join("\n") + "\n";

export function parseHoldout(text: string, candidates: readonly HoldoutPair[]): HoldoutLoad {
  const issues: string[] = [], header = text.split(/\r?\n/, 1)[0]?.split(",").map((c) => c.trim()) ?? [];
  if (header.join(",") !== HOLDOUT_HEADER.join(",")) issues.push(`header must be exactly ${HOLDOUT_HEADER.join(",")}`);
  const byId = new Map(candidates.map((p) => [p.id, p])), seen = new Set<string>(), labels: HumanLabel[] = [];
  let unsure = 0, blank = 0;
  parseCsv(text).forEach((row, index) => {
    const line = index + 2, pair = byId.get(row.pair_id ?? "");
    if (!pair) { issues.push(`line ${line}: ${row.pair_id} is not a holdout candidate`); return; }
    if (seen.has(pair.id)) { issues.push(`line ${line}: ${pair.id} appears twice`); return; }
    seen.add(pair.id);
    if (row.cuisine !== pair.cuisine || row.anchor !== pair.anchorName || row.side !== pair.sideName || row.occasion !== pair.occasion) {
      issues.push(`line ${line}: ${pair.id} was edited (cuisine, occasion or names differ from the template)`); return;
    }
    const label = (row.label ?? "").trim().toLowerCase(), labeller = (row.labeller ?? "").trim();
    if (!label) { blank += 1; return; }
    if (!["yes", "no", "unsure"].includes(label)) { issues.push(`line ${line}: label must be yes, no or unsure`); return; }
    if (!labeller) { issues.push(`line ${line}: a labelled row needs the labeller's initials`); return; }
    if (MODEL_LABELLER.test(labeller)) {
      issues.push(`line ${line}: labeller "${labeller}" names a model; the holdout is human-labelled only`); return;
    }
    if (label === "unsure") unsure += 1;
    else labels.push({ id: pair.id, cuisine: pair.cuisine, label: label === "yes" ? 1 : 0, labeller });
  });
  return { labels, unsure, blank, issues };
}
export const loadHoldout = (candidates: readonly HoldoutPair[], path = HOLDOUT_CSV): HoldoutLoad =>
  parseHoldout(readFileSync(path, "utf8"), candidates);
export const holdoutShortfall = (load: HoldoutLoad): string[] => [
  ...load.issues,
  ...(load.labels.length < MIN_LABELLED ? [`${load.labels.length} yes/no labels; the gate needs at least ${MIN_LABELLED}`] : []),
  ...CUISINES.flatMap((c) => {
    const n = load.labels.filter((l) => l.cuisine === c).length;
    return n < MIN_PER_CUISINE ? [`${c}: ${n} yes/no labels; at least ${MIN_PER_CUISINE} per cuisine`] : [];
  }),
];
async function main(argv: readonly string[]): Promise<void> {
  if (!argv.includes("--write-template")) throw new Error("usage: holdout.ts --write-template");
  const [{ existsSync, writeFileSync }, { fixedPairs, holdoutCandidates }] = await Promise.all([
    import("node:fs"), import("@/scripts/pairing/pairs")]);
  const cands = holdoutCandidates(fixedPairs());
  if (existsSync(HOLDOUT_CSV) && loadHoldout(cands).labels.length + loadHoldout(cands).unsure > 0) {
    throw new Error(`${HOLDOUT_CSV} already holds labels; not overwriting`);
  }
  writeFileSync(HOLDOUT_CSV, holdoutTemplate(cands));
  console.log(`wrote ${cands.length} pairs to ${HOLDOUT_CSV}`);
}
if (process.argv[1]?.endsWith("scripts/pairing/holdout.ts")) {
  main(process.argv.slice(2)).catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
}
