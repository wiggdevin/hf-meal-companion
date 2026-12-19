/** Builds, diffs and atomically batches `catalog_food_inputs` rows for the W4 import. */
import type { InputPlan } from "@/scripts/priors/fndds-inputs";

export type CatalogFood = { id: number; source: string; source_id: string };
export type ActiveRevision = { id: number; catalog_food_id: number; catalog_version_id: number };
export type InputRow = {
  food_revision_id: number; seq: number; input_catalog_food_id: number; grams: number; source: "fndds"; estimated: true;
};
export type StoredRow = Omit<InputRow, "source" | "estimated"> & { source: string; estimated: boolean };
export type RowsResult = { rows: InputRow[]; problems: string[]; dishes: number; revisionIds: Set<number> };
export type RowDiff = { upserts: InputRow[]; deletes: { food_revision_id: number; seq: number }[]; unchanged: number };
const key = (a: string | number, b: string | number) => `${a}|${b}`;

export function buildRows(plan: InputPlan, foods: readonly CatalogFood[], active: readonly ActiveRevision[],
  releaseVersionId: number): RowsResult {
  const foodId = new Map(foods.map((f) => [key(f.source, f.source_id), Number(f.id)]));
  const revOf = new Map(active.map((r) => [Number(r.catalog_food_id), r]));
  const out: RowsResult = { rows: [], problems: [], dishes: 0, revisionIds: new Set() };
  for (const [dishFdcId, inputs] of plan.dishes) {
    const df = foodId.get(key("fdc_fndds", dishFdcId)), rev = df === undefined ? undefined : revOf.get(df);
    if (!rev) { out.problems.push(`dish ${dishFdcId}: no active fdc_fndds revision in the catalog`); continue; }
    if (Number(rev.catalog_version_id) !== releaseVersionId) {
      out.problems.push(`dish ${dishFdcId}: active revision ${rev.id} belongs to catalog version `
        + `${rev.catalog_version_id}, not ${releaseVersionId} (the pinned FNDDS release)`);
      continue;
    }
    const rows: InputRow[] = [];
    for (const inp of inputs) {
      const target = foodId.get(key(inp.source, inp.fdcId));
      if (target === undefined) {
        out.problems.push(`dish ${dishFdcId} seq ${inp.seq}: ${inp.source} ${inp.fdcId} (code ${inp.code}) is not in the catalog`);
      } else rows.push({ food_revision_id: Number(rev.id), seq: inp.seq, input_catalog_food_id: target,
        grams: inp.grams, source: "fndds", estimated: true });
    }
    if (rows.length !== inputs.length) continue;
    out.rows.push(...rows);
    out.dishes += 1;
    out.revisionIds.add(Number(rev.id));
  }
  return out;
}
export function diffRows(planned: readonly InputRow[], stored: readonly StoredRow[], revIds: ReadonlySet<number>): RowDiff {
  const storedAt = new Map(stored.map((r) => [key(r.food_revision_id, r.seq), r]));
  const plannedAt = new Set(planned.map((r) => key(r.food_revision_id, r.seq)));
  const diff: RowDiff = { upserts: [], deletes: [], unchanged: 0 };
  for (const r of planned) {
    const c = storedAt.get(key(r.food_revision_id, r.seq));
    const same = c && Number(c.input_catalog_food_id) === r.input_catalog_food_id
      && Number(c.grams) === r.grams && c.source === r.source && c.estimated === r.estimated;
    if (same) diff.unchanged += 1; else diff.upserts.push(r);
  }
  for (const r of stored) {
    if (revIds.has(Number(r.food_revision_id)) && !plannedAt.has(key(r.food_revision_id, r.seq))) {
      diff.deletes.push({ food_revision_id: Number(r.food_revision_id), seq: Number(r.seq) });
    }
  }
  return diff;
}
export function batchByDish(rows: readonly InputRow[], max = 500): InputRow[][] {
  const byDish = new Map<number, InputRow[]>();
  for (const r of rows) byDish.set(r.food_revision_id, [...(byDish.get(r.food_revision_id) ?? []), r]);
  const batches: InputRow[][] = [];
  let cur: InputRow[] = [];
  for (const dish of byDish.values()) {
    if (cur.length && cur.length + dish.length > max) { batches.push(cur); cur = []; }
    cur.push(...dish);
  }
  return cur.length ? [...batches, cur] : batches;
}
export function replaceBatches(planned: readonly InputRow[], diff: RowDiff, max = 500): InputRow[][] {
  const changed = new Set([...diff.upserts, ...diff.deletes].map((r) => r.food_revision_id));
  return batchByDish(planned.filter((r) => changed.has(r.food_revision_id)), max);
}
