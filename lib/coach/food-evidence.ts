import type { EvidenceByName } from "@/lib/coach/policy";
import { catalogNameMatches } from "@/lib/coach/food-names";

type Entry = EvidenceByName[string];
const key = (name: string) => name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/\s+/g, " ");

export const unknownFoodEvidence = (onAvoidList = false): Entry => ({
  foodRefId: null, catalogFoodRevisionId: null, allergenTags: null, category: null,
  onEatsList: false, onAvoidList, ambiguous: true,
});

function combine(entries: Entry[]): Entry {
  const avoided = entries.some((e) => e.onAvoidList);
  const ids = new Set(entries.flatMap((e) => e.refs ?? (e.foodRefId ? [e.foodRefId] : [])));
  const revs = new Set(entries.map((e) => e.catalogFoodRevisionId).filter((id) => id != null));
  const tags = new Set(entries.filter((e) => e.allergenTags != null).map((e) => JSON.stringify([...e.allergenTags!].sort())));
  return ids.size > 1 || revs.size > 1 || tags.size > 1 || entries.some((e) => e.ambiguous)
    ? { ...unknownFoodEvidence(avoided), refs: [...ids] } : { ...entries.at(-1)!, onAvoidList: avoided };
}

/** True when the food is the one the name stands for, or one of several: enough to keep a record, never to call the name safe. */
export const isFoodOfEntry = (entry: Entry, foodRefId: string): boolean => entry.foodRefId === foodRefId || !!entry.refs?.includes(foodRefId);

export function foodEvidenceFor(evidence: EvidenceByName, name: string): Entry | undefined {
  const entries = Object.entries(evidence).filter(([held]) => catalogNameMatches(held, name)).map(([, v]) => v);
  return entries.length ? combine(entries) : undefined;
}

export function recordFoodEvidence(evidence: EvidenceByName, name: string, entry: Entry): void {
  const matching = Object.keys(evidence).filter((held) => key(held) === key(name));
  const combined = combine([...matching.map((held) => evidence[held]), entry]);
  for (const held of matching) evidence[held] = combined;
  evidence[name] = combined;
}

export function mergeFoodEvidence(...sources: EvidenceByName[]): EvidenceByName {
  const merged: EvidenceByName = {};
  for (const source of sources) for (const [name, entry] of Object.entries(source)) recordFoodEvidence(merged, name, entry);
  return merged;
}
