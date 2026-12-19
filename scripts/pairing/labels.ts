/** Append-only offline Jev pair-label store keyed by model, prompt, rubric and item. */
import { writeFileSync } from "node:fs";
import { z } from "zod";
import { sha256Hex } from "@/lib/foods/sha256";
import {
  PAIR_PROMPT_VERSION, PAIR_QUESTION, PAIR_RUBRIC_VERSION, pairItemState, type PairItem,
} from "@/lib/foods/pairing/questions";
import { canonical, readJson } from "@/scripts/priors/artifact-io";

export const LABEL_STORE_PATH = "scripts/pairing/data/jev-pair-labels.json";
const LabelSchema = z.strictObject({
  key: z.string().regex(/^[0-9a-f]{64}$/), id: z.string(), model: z.string().min(1),
  promptVersion: z.string(), rubricVersion: z.string(), p: z.number().min(0).max(1),
});
const StoreSchema = z.strictObject({ version: z.literal(1), purpose: z.literal("pair_plausibility"), labels: z.array(LabelSchema) });
export type JevLabel = z.infer<typeof LabelSchema>;
export type LabelStore = z.infer<typeof StoreSchema>;
export const emptyStore = (): LabelStore => ({ version: 1, purpose: "pair_plausibility", labels: [] });
export const labelKey = (model: string, item: PairItem): string => sha256Hex(canonical({
  model, promptVersion: PAIR_PROMPT_VERSION, rubricVersion: PAIR_RUBRIC_VERSION, question: PAIR_QUESTION, item: pairItemState(item),
}));
export function readStore(path = LABEL_STORE_PATH): LabelStore {
  const raw = readJson(path);
  if (raw === null) return emptyStore();
  const parsed = StoreSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`malformed Jev label store ${path}`);
  return parsed.data;
}
export const storeText = (s: LabelStore): string => {
  const labels = [...s.labels].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return `{"labels":[\n${labels.map(canonical).join(",\n")}\n],"purpose":"pair_plausibility","version":1}\n`;
};
export const writeStore = (s: LabelStore, path = LABEL_STORE_PATH): void => { writeFileSync(path, storeText(s)); };
export const missingItems = (s: LabelStore, items: readonly PairItem[], model: string): PairItem[] => {
  const have = new Set(s.labels.map((l) => l.key));
  return items.filter((item) => !have.has(labelKey(model, item)));
};
export function mergeLabels(s: LabelStore, answers: readonly { item: PairItem; p: number }[], model: string): LabelStore {
  const have = new Set(s.labels.map((l) => l.key)), added: JevLabel[] = [];
  for (const { item, p } of answers) {
    const key = labelKey(model, item);
    if (have.has(key)) continue;
    have.add(key);
    added.push({ key, id: item.id, model, promptVersion: PAIR_PROMPT_VERSION, rubricVersion: PAIR_RUBRIC_VERSION, p });
  }
  return { ...s, labels: [...s.labels, ...added] };
}
export function labelsFor(s: LabelStore, items: readonly PairItem[], model: string): Map<string, number> {
  const byKey = new Map(s.labels.map((l) => [l.key, l.p]));
  return new Map(items.flatMap((i) => { const p = byKey.get(labelKey(model, i)); return p === undefined ? [] : [[i.id, p] as const]; }));
}
