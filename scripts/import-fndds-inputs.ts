// Phase 18 W4: import documented FNDDS 2021-2023 recipes into catalog_food_inputs (dry-run by default).
import type { SupabaseClient } from "@supabase/supabase-js";
import { join } from "node:path";
import { adminClient } from "@/lib/server/admin";
import { fetchAllChunked, fetchAllRows } from "@/lib/server/paged-read";
import { loadInputPlan } from "@/scripts/priors/fndds-inputs";
import {
  buildRows, diffRows, replaceBatches, type ActiveRevision, type CatalogFood, type InputRow, type RowsResult, type StoredRow,
} from "@/scripts/priors/fndds-inputs-rows";
import {
  nutrientKey, portionKey, postWriteFindings, readReleaseFiles, releaseFindings,
  type CatalogVersion, type FingerprintRow, type ReleaseEvidence,
} from "@/scripts/priors/fndds-release";
import { assertImportTarget, parseImportArgs } from "@/scripts/priors/import-guard";
import { FNDDS_FILES, FNDDS_RELEASE, FOUNDATION_SOURCE, INPUT_SOURCES, SR_FILES } from "@/scripts/priors/input-sources";
import { sha256File } from "@/scripts/priors/inputs";
import { licenceFindings } from "@/scripts/priors/sources";
import { resolveWorkspace } from "@/scripts/priors/workspace";
import { errMsg, runCli } from "./_root-a-cli";

const SOURCES = ["fdc_fndds", "fdc_sr_legacy", "fdc_foundation"];
export type ReplaceDishes = (revisionIds: number[], rows: InputRow[]) => Promise<void>;
async function readCatalog(admin: SupabaseClient) {
  const [versions, foods] = await Promise.all([
    fetchAllRows<CatalogVersion>((f, t) => admin.from("catalog_versions")
      .select("id,source,version_label,is_active").eq("source", FNDDS_RELEASE.catalogSource).order("id").range(f, t)),
    fetchAllRows<CatalogFood>((f, t) => admin.from("catalog_foods")
      .select("id,source,source_id").in("source", SOURCES).order("id").range(f, t)),
  ]);
  const dishIds = foods.filter((f) => f.source === "fdc_fndds").map((f) => Number(f.id));
  const active = await fetchAllChunked<number, ActiveRevision>(dishIds, (b, f, t) =>
    admin.from("catalog_food_revisions").select("id,catalog_food_id,catalog_version_id")
      .eq("is_active", true).in("catalog_food_id", b).order("id").range(f, t));
  return { foods, active, versions };
}
async function readVersionRows(admin: SupabaseClient, versions: readonly CatalogVersion[]): Promise<FingerprintRow[]> {
  const match = versions.filter((v) => v.source === FNDDS_RELEASE.catalogSource && v.version_label === FNDDS_RELEASE.versionLabel);
  if (match.length !== 1) return [];
  const ver = match[0].id;
  type Rev = { id: number; description: string; content_hash: string;
    catalog_foods: { source_id: string } | { source_id: string }[] | null };
  type Nut = { food_revision_id: number; nutrient_code: string; amount_per_100g: unknown };
  type Port = { food_revision_id: number; seq: number; description: string; gram_weight: unknown; is_default: boolean };
  const revs = await fetchAllRows<Rev>((f, t) => admin.from("catalog_food_revisions")
    .select("id,description,content_hash,catalog_foods(source_id)").eq("catalog_version_id", ver).order("id").range(f, t));
  const byId = new Map(revs.map((r) => {
    const food = Array.isArray(r.catalog_foods) ? r.catalog_foods[0] : r.catalog_foods;
    return [Number(r.id), { fdcId: food?.source_id ?? "", description: r.description, contentHash: r.content_hash,
      nutrients: [] as string[], portions: [] as string[] }];
  }));
  const [nuts, ports] = await Promise.all([
    fetchAllRows<Nut>((f, t) => admin.from("catalog_food_nutrients")
      .select("food_revision_id,nutrient_code,amount_per_100g,catalog_food_revisions!inner(catalog_version_id)")
      .eq("catalog_food_revisions.catalog_version_id", ver).neq("nutrient_code", "energy_kcal_calc")
      .order("food_revision_id").order("nutrient_code").range(f, t)),
    fetchAllRows<Port>((f, t) => admin.from("catalog_portions")
      .select("food_revision_id,seq,description,gram_weight,is_default,catalog_food_revisions!inner(catalog_version_id)")
      .eq("catalog_food_revisions.catalog_version_id", ver).order("food_revision_id").order("seq").range(f, t)),
  ]);
  for (const n of nuts) byId.get(Number(n.food_revision_id))?.nutrients.push(nutrientKey(n.nutrient_code, n.amount_per_100g));
  for (const p of ports) byId.get(Number(p.food_revision_id))?.portions.push(portionKey(p.seq, p.description, p.gram_weight, p.is_default));
  return [...byId.values()];
}
async function proveRelease(admin: SupabaseClient, files: Omit<ReleaseEvidence, "versions" | "dbRows">) {
  const catalog = await readCatalog(admin);
  return { catalog, release: releaseFindings({ ...files, versions: catalog.versions,
    dbRows: await readVersionRows(admin, catalog.versions) }) };
}
async function readStored(admin: SupabaseClient): Promise<StoredRow[]> {
  try {
    return await fetchAllRows<StoredRow>((f, t) => admin.from("catalog_food_inputs")
      .select("food_revision_id,seq,input_catalog_food_id,grams,source,estimated").order("food_revision_id").order("seq").range(f, t));
  } catch (e) { throw new Error(`catalog_food_inputs read failed (${errMsg(e)}); apply migrations 20261214100000..100200 first`); }
}
export const rpcReplace = (admin: SupabaseClient): ReplaceDishes => async (revisionIds, rows) => {
  const { error } = await admin.rpc("catalog_replace_food_inputs", { p_revision_ids: revisionIds, p_rows: rows });
  if (error) throw new Error(`catalog_replace_food_inputs failed: ${error.message}`);
};
export async function writeDishes(batches: readonly InputRow[][], replace: ReplaceDishes): Promise<number> {
  let written = 0;
  for (const b of batches) { await replace([...new Set(b.map((r) => r.food_revision_id))], b); written += b.length; }
  return written;
}
export async function main(argv: string[]): Promise<number> {
  const args = parseImportArgs(argv);
  assertImportTarget(args, process.env.SUPABASE_URL ?? process.env.SUPABASE_TEST_URL);
  const licence = licenceFindings(INPUT_SOURCES, false);
  if (licence.length) throw new Error(licence.map((i) => `${i.source}: ${i.problem}`).join("; "));
  const ws = resolveWorkspace(process.cwd());
  const plan = loadInputPlan(ws);
  const r = plan.report;
  console.log("sources (sha256):");
  for (const f of [FNDDS_RELEASE.zip, FNDDS_FILES.inputs, FNDDS_FILES.codes, SR_FILES.foods,
    SR_FILES.descriptions, FOUNDATION_SOURCE.files[0]]) console.log(`  ${f} ${sha256File(join(ws, f))}`);
  console.log(`FNDDS ${r.fnddsFoods}; listing ${r.dishesListingInputs}; stored ${r.dishesWithStoredInputs}; `
    + `rows ${r.storedRows}/${r.sourceRows} (fndds ${r.byKind.fndds}, sr_legacy ${r.byKind.sr_legacy}, `
    + `foundation ${r.byKind.foundation}, sr_modified ${r.byKind.sr_modified}); fortificants ${r.fortificantRows}`);
  console.log(`unresolved codes ${r.unresolved.length}`);
  for (const u of r.unresolved.slice(0, 50)) console.log(`  dish ${u.dishFdcId} seq ${u.seq}: ${u.code} "${u.description}"`);
  const [admin, files] = [adminClient(), readReleaseFiles(ws)];
  const { catalog, release } = await proveRelease(admin, files);
  for (const f of release.findings) console.log(`  ${f}`);
  console.log(`release: ${release.versionId === null ? "NOT proven" : `catalog version ${release.versionId}`} `
    + `(${FNDDS_RELEASE.catalogSource} ${FNDDS_RELEASE.versionLabel}, zip ${FNDDS_RELEASE.zipSha256.slice(0, 12)}…)`);
  const rows: RowsResult = release.versionId === null ? { rows: [], problems: [], dishes: 0, revisionIds: new Set() }
    : buildRows(plan, catalog.foods, catalog.active, release.versionId);
  const diff = diffRows(rows.rows, await readStored(admin), rows.revisionIds);
  const batches = replaceBatches(rows.rows, diff);
  console.log(`catalog: ${rows.dishes} dishes, ${rows.rows.length} rows; ${rows.problems.length} problem(s)`);
  for (const p of rows.problems.slice(0, 50)) console.log(`  problem: ${p}`);
  console.log(`${args.commit ? "writing" : "would write"}: ${diff.upserts.length} new/changed, `
    + `${diff.deletes.length} stale, ${diff.unchanged} unchanged; ${batches.length} batch(es)`);
  if (r.unresolved.length + rows.problems.length + release.findings.length) {
    console.error(`refused, nothing written: ${r.unresolved.length} unresolved, `
      + `${release.findings.length} release finding(s), ${rows.problems.length} catalog problem(s)`);
    return 1;
  }
  if (!args.commit) {
    console.log("dry run: nothing written (pass --commit; a remote target also needs --production --project-ref <ref>)");
    return 0;
  }
  await writeDishes(batches, rpcReplace(admin));
  const recheck = await proveRelease(admin, files);
  const moved = [...postWriteFindings(release.versionId!, recheck.release),
    ...buildRows(plan, recheck.catalog.foods, recheck.catalog.active, recheck.release.versionId ?? -1).problems];
  if (moved.length) {
    for (const f of moved.slice(0, 50)) console.error(`  ${f}`);
    console.error("verify failed: the catalog changed during the import; re-run the dry run, then the import");
    return 1;
  }
  const after = diffRows(rows.rows, await readStored(admin), rows.revisionIds);
  if (after.upserts.length || after.deletes.length) {
    console.error(`verify failed: ${after.upserts.length} row(s) still differ, ${after.deletes.length} stale`);
    return 1;
  }
  console.log(`verified: ${rows.rows.length} rows for ${rows.dishes} dishes match the plan`);
  return 0;
}
runCli(import.meta.url, main);
