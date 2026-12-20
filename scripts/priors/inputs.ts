/** Loads non-survey W1b inputs (FNDDS recipes, universe SR refs, SR nutrient profiles). */
import { join } from "node:path";
import { deriveItem, type UniverseItem } from "@/lib/foods/universe/derive";
import { UNIVERSE } from "@/lib/foods/universe/manifest";
import { sha256File } from "@/scripts/priors/artifact-io";
import { readCsv } from "@/scripts/priors/csv";
import { createExpander, createMatcher, type FnddsRelease, type Ingredient, type UniverseRef } from "@/scripts/priors/crosswalk";
import { at } from "@/scripts/priors/sources";

export { sha256File };
export const FNDDS_DIRS = {
  "2021-2023": at("fndds", "2021-2023"), "2019-2020": at("fndds", "2019-2020"), "2017-2018": at("fndds", "2017-2018"),
} as const;
export type FnddsLabel = keyof typeof FNDDS_DIRS;
export type UniverseInputs = { items: UniverseItem[]; refs: UniverseRef[] };
export type Crosswalk = {
  universe: UniverseInputs; match: ReturnType<typeof createMatcher>; fndds: Record<FnddsLabel, FnddsRelease>;
  expanders: [ReturnType<typeof createExpander>, ReturnType<typeof createExpander>];
};
export const NUTRIENT_IDS = ["1008", "1051", "1003", "1004", "1005", "1079", "2000", "1258", "1253", "1093",
  "1092", "1087", "1089", "1162", "1106"] as const;
export const universeItems = (): UniverseItem[] => UNIVERSE.map(deriveItem).filter((i): i is UniverseItem => i !== null);

export function loadFndds(workspace: string, label: FnddsLabel): FnddsRelease {
  const dir = join(workspace, FNDDS_DIRS[label]);
  const codeOf = new Map(readCsv(join(dir, "survey_fndds_food.csv")).map((r) => [r.fdc_id, r.food_code]));
  const ingredients = new Map<string, (Ingredient & { seq: number })[]>();
  for (const r of readCsv(join(dir, "input_food.csv"))) {
    const code = codeOf.get(r.fdc_id), grams = Number(r.gram_weight);
    if (!code || !Number.isFinite(grams)) continue;
    const list = ingredients.get(code) ?? [];
    list.push({ code: r.sr_code, description: r.sr_description, grams, seq: Number(r.seq_num) });
    ingredients.set(code, list);
  }
  for (const list of ingredients.values()) list.sort((a, b) => a.seq - b.seq || a.code.localeCompare(b.code));
  return { label, ingredients };
}
export function loadUniverse(workspace: string): UniverseInputs {
  const ndbOf = new Map(readCsv(join(workspace, at("sr_legacy", "sr_legacy_food.csv"))).map((r) => [r.fdc_id, r.NDB_number]));
  const items = universeItems();
  return { items, refs: items.map((i, order) => ({
    key: i.entry.id, ndb: ndbOf.get(String(i.entry.fdcId)) ?? null, sr: i.row.sr, order,
  })) };
}
export function loadCrosswalk(workspace: string): Crosswalk {
  const universe = loadUniverse(workspace), match = createMatcher(universe.refs);
  const fndds = { "2021-2023": loadFndds(workspace, "2021-2023"), "2019-2020": loadFndds(workspace, "2019-2020"),
    "2017-2018": loadFndds(workspace, "2017-2018") };
  return { universe, match, fndds, expanders: [
    createExpander([fndds["2019-2020"], fndds["2017-2018"], fndds["2021-2023"]], match),
    createExpander([fndds["2021-2023"], fndds["2019-2020"], fndds["2017-2018"]], match),
  ] };
}
export function loadNutrients(workspace: string, fdcIds: ReadonlySet<string>): Map<string, number[]> {
  const index = new Map<string, number>(NUTRIENT_IDS.map((id, i) => [id, i])), out = new Map<string, number[]>();
  for (const r of readCsv(join(workspace, at("sr_legacy", "food_nutrient.csv")))) {
    const pos = fdcIds.has(r.fdc_id) ? index.get(r.nutrient_id) : undefined;
    if (pos === undefined) continue;
    const vec = out.get(r.fdc_id) ?? NUTRIENT_IDS.map(() => 0);
    vec[pos] = Number(r.amount) || 0;
    out.set(r.fdc_id, vec);
  }
  return out;
}
