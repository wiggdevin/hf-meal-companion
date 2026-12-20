/** Resolves documented FNDDS 2021-2023 recipe inputs to catalog food ids (offline W4 import). */
import { join } from "node:path";
import { readCsv } from "@/scripts/priors/csv";
import { FNDDS_FILES, FOUNDATION_SOURCE, SR_FILES } from "@/scripts/priors/input-sources";

export type CatalogSource = "fdc_fndds" | "fdc_sr_legacy" | "fdc_foundation";
export type InputKind = "fndds" | "sr_legacy" | "foundation" | "sr_modified";
export type CodeResolution = { kind: InputKind; source: CatalogSource; fdcId: string } | { kind: "fortificant" } | null;
export type CodeMaps = {
  fnddsByCode: ReadonlyMap<string, string>; foundationByNdb: ReadonlyMap<string, string>;
  srByNdb: ReadonlyMap<string, { fdcId: string; description: string }>;
};
export type SourceInput = { seq: number; code: string; description: string; grams: number };
export type PlannedInput = SourceInput & { source: CatalogSource; fdcId: string; kind: InputKind };
export type Unresolved = { dishFdcId: string; seq: number; code: string; description: string };
export type InputPlan = {
  dishes: Map<string, PlannedInput[]>;
  report: {
    fnddsFoods: number; dishesListingInputs: number; dishesWithStoredInputs: number; sourceRows: number; storedRows: number;
    fortificantRows: number; byKind: Record<InputKind, number>; fortificantCodes: string[]; unresolved: Unresolved[];
    singleInputDishes: number;
  };
};
const FORTIFICANT_CODE = /^999\d{3}$/, FORTIFICANT_TEXT = /\bas ingredient\b|\bcomposite\b/i, MODIFIED_CODE = /^9\d{5}$/;
const MODIFIED_TEXT = /^(?:REDUCED SODIUM|LOW SODIUM|LOW FAT|REDUCED FAT|NO SALT ADDED|UNSALTED):\s*(.+)$/;

export function resolveCode(code: string, description: string, maps: CodeMaps): CodeResolution {
  if (/^\d{8}$/.test(code)) {
    const fdcId = maps.fnddsByCode.get(code);
    return fdcId ? { kind: "fndds", source: "fdc_fndds", fdcId } : null;
  }
  const sr = maps.srByNdb.get(code);
  if (sr) return { kind: "sr_legacy", source: "fdc_sr_legacy", fdcId: sr.fdcId };
  const foundation = maps.foundationByNdb.get(code);
  if (foundation) return { kind: "foundation", source: "fdc_foundation", fdcId: foundation };
  if (FORTIFICANT_CODE.test(code) && FORTIFICANT_TEXT.test(description)) return { kind: "fortificant" };
  const modified = MODIFIED_CODE.test(code) ? MODIFIED_TEXT.exec(description.trim()) : null;
  const base = modified ? maps.srByNdb.get(String(Number(code.slice(1)))) : undefined;
  return base && base.description.toLowerCase().startsWith(modified![1].toLowerCase())
    ? { kind: "sr_modified", source: "fdc_sr_legacy", fdcId: base.fdcId } : null;
}
export function planInputs(rows: readonly Record<string, string>[], fnddsFoods: readonly Record<string, string>[],
  maps: CodeMaps): InputPlan {
  const byDish = new Map<string, SourceInput[]>();
  for (const r of rows) {
    const grams = Number(r.gram_weight), seq = Number(r.seq_num);
    if (!Number.isFinite(grams) || grams <= 0 || !Number.isInteger(seq) || seq <= 0) {
      throw new Error(`input_food row ${r.id}: gram_weight ${r.gram_weight} / seq_num ${r.seq_num} out of range`);
    }
    const list = byDish.get(r.fdc_id) ?? [];
    if (list.some((item) => item.seq === seq)) throw new Error(`dish ${r.fdc_id}: seq ${seq} listed twice`);
    byDish.set(r.fdc_id, [...list, { seq, code: r.sr_code, description: r.sr_description, grams }]);
  }
  const report: InputPlan["report"] = {
    fnddsFoods: fnddsFoods.length, dishesListingInputs: 0, dishesWithStoredInputs: 0, sourceRows: rows.length, storedRows: 0,
    fortificantRows: 0, byKind: { fndds: 0, sr_legacy: 0, foundation: 0, sr_modified: 0 },
    fortificantCodes: [], unresolved: [], singleInputDishes: 0,
  };
  const dishes = new Map<string, PlannedInput[]>(), fortificants = new Set<string>();
  const known = new Set(fnddsFoods.map((f) => f.fdc_id));
  for (const dishFdcId of [...byDish.keys()].sort((a, b) => Number(a) - Number(b))) {
    if (!known.has(dishFdcId)) throw new Error(`input_food names dish ${dishFdcId}, which survey_fndds_food does not list`);
    report.dishesListingInputs += 1;
    const stored: PlannedInput[] = [];
    for (const input of byDish.get(dishFdcId)!.sort((a, b) => a.seq - b.seq)) {
      const res = resolveCode(input.code, input.description, maps);
      if (!res) report.unresolved.push({ dishFdcId, seq: input.seq, code: input.code, description: input.description });
      else if (res.kind === "fortificant") { report.fortificantRows += 1; fortificants.add(input.code); }
      else { stored.push({ ...input, ...res }); report.byKind[res.kind] += 1; }
    }
    if (!stored.length) continue;
    dishes.set(dishFdcId, stored);
    report.dishesWithStoredInputs += 1;
    report.storedRows += stored.length;
    if (stored.length === 1) report.singleInputDishes += 1;
  }
  report.fortificantCodes = [...fortificants].sort();
  return { dishes, report };
}
export function loadInputPlan(workspace: string): InputPlan {
  const read = (p: string) => readCsv(join(workspace, p)), fnddsFoods = read(FNDDS_FILES.codes);
  const srDesc = new Map(read(SR_FILES.descriptions).map((r) => [r.fdc_id, r.description]));
  return planInputs(read(FNDDS_FILES.inputs), fnddsFoods, {
    fnddsByCode: new Map(fnddsFoods.map((r) => [r.food_code, r.fdc_id])),
    srByNdb: new Map(read(SR_FILES.foods).map((r) => [r.NDB_number, { fdcId: r.fdc_id, description: srDesc.get(r.fdc_id) ?? "" }])),
    foundationByNdb: new Map(read(FOUNDATION_SOURCE.files[0]).map((r) => [r.NDB_number, r.fdc_id])),
  });
}
