// Phase 18 W1: deterministically annotate universe catalog revisions (dry-run unless --commit).
import { policyCategoriesFor } from "@/lib/catalog/category-map";
import { deriveItem, type UniverseItem } from "@/lib/foods/universe/derive";
import { UNIVERSE, UNIVERSE_VERSION } from "@/lib/foods/universe/manifest";
import { EVIDENCE_KEYS, evidenceFromInputs, mergeEvidence, type StoredAllergenEvidence } from "@/lib/policy/allergens";
import { adminClient } from "@/lib/server/admin";
import { readAllergenEvidence, recordAllergenEvidence, type EvidenceByFood, type EvidenceFood }
  from "@/lib/server/allergen-evidence";
import { fetchAllChunked } from "@/lib/server/paged-read";
import { assertWriteTarget, runCli } from "./_root-a-cli";

export const SR_SOURCE = "fdc_sr_legacy";
export type CatalogRevision = { id: number; source_id: string; description: string; category: string | null;
  policy_categories: string[] | null; is_active: boolean };
export type AnnotationPlan = { problems: string[]; categoryWrites: { revisionId: number; itemId: string; keys: string[] }[];
  evidenceFoods: EvidenceFood[]; evidenceChanges: string[] };
export const assertCommitTarget = (argv: readonly string[], url: string | undefined) =>
  assertWriteTarget(argv, url, { writeFlag: "--commit" });
const sameKeys = (a: string[] | null, b: string[]) =>
  a !== null && a.length === b.length && [...a].sort().every((k, i) => k === [...b].sort()[i]);
const sameEv = (a: StoredAllergenEvidence | undefined, b: StoredAllergenEvidence) =>
  !!a && a.level === b.level && a.labelComplete === b.labelComplete && !!a.held === !!b.held;
export function planAnnotations(items: readonly UniverseItem[], revs: readonly CatalogRevision[],
  stored: EvidenceByFood): AnnotationPlan {
  const plan: AnnotationPlan = { problems: [], categoryWrites: [], evidenceFoods: [], evidenceChanges: [] };
  for (const item of items) {
    const active = revs.filter((r) => r.source_id === String(item.entry.fdcId) && r.is_active);
    if (active.length !== 1) {
      plan.problems.push(`${item.entry.id}: ${active.length} active ${SR_SOURCE} revisions for fdc ${item.entry.fdcId}`);
      continue;
    }
    const rev = active[0];
    if (rev.description !== item.row.sr || (rev.category ?? null) !== (item.row.srCategory ?? null)) {
      plan.problems.push(`${item.entry.id}: revision ${rev.id} reads "${rev.description}" (${rev.category}), `
        + `the bundled row "${item.row.sr}" (${item.row.srCategory})`);
      continue;
    }
    const keys = policyCategoriesFor({ description: rev.description, category: rev.category });
    if (!sameKeys(rev.policy_categories, keys)) plan.categoryWrites.push({ revisionId: rev.id, itemId: item.entry.id, keys });
    const foodKey = `catalog_revision:${rev.id}`;
    plan.evidenceFoods.push({ foodKey, userId: null, ingredientsText: null, labelComplete: false, foodName: rev.description });
    const derived = evidenceFromInputs({ ingredientsText: null, labelComplete: false, foodName: rev.description });
    const current = stored.get(foodKey) ?? {};
    for (const key of EVIDENCE_KEYS) {
      const next = current[key]?.held ? current[key] : mergeEvidence(current[key], derived[key]) ?? derived[key];
      if (!sameEv(current[key], next)) plan.evidenceChanges.push(`${item.entry.id}:${key}`);
    }
  }
  return plan;
}
export async function main(argv: string[]): Promise<void> {
  const unknown = argv.filter((a) => !["--commit", "--production"].includes(a));
  if (unknown.length) throw new Error(`unknown argument: ${unknown.join(", ")}`);
  assertCommitTarget(argv, process.env.SUPABASE_URL ?? process.env.SUPABASE_TEST_URL);
  const [commit, admin] = [argv.includes("--commit"), adminClient()];
  const items = UNIVERSE.map(deriveItem).filter((i): i is UniverseItem => i !== null);
  type Row = { source_id: string; catalog_food_revisions: Omit<CatalogRevision, "source_id">[] };
  const raw = await fetchAllChunked<string, Row>(items.map((i) => String(i.entry.fdcId)), (b, f, t) =>
    admin.from("catalog_foods").select("source_id,catalog_food_revisions(id,description,category,policy_categories,is_active)")
      .eq("source", SR_SOURCE).in("source_id", b).order("id").range(f, t));
  const revs = raw.flatMap((r) => r.catalog_food_revisions.map((rev) => ({ ...rev, source_id: r.source_id })));
  const plan = planAnnotations(items, revs, await readAllergenEvidence(
    admin, revs.filter((r) => r.is_active).map((r) => `catalog_revision:${r.id}`)));
  const verb = commit ? "to write" : "would change";
  console.log(`universe ${UNIVERSE_VERSION}: ${items.length} items, ${plan.evidenceFoods.length} identified`);
  for (const p of plan.problems) console.log(`  problem: ${p}`);
  console.log(`policy_categories: ${plan.categoryWrites.length} revision(s) ${verb}\n`
    + `evidence: ${plan.evidenceChanges.length} row(s) ${verb}`);
  if (commit) {
    for (const w of plan.categoryWrites) {
      const { error } = await admin.from("catalog_food_revisions").update({ policy_categories: w.keys }).eq("id", w.revisionId);
      if (error) throw new Error(`policy_categories update failed for revision ${w.revisionId}: ${error.message}`);
    }
    const res = await recordAllergenEvidence(admin, plan.evidenceFoods);
    if (res.errors > 0) throw new Error("allergen evidence write failed");
    console.log(`wrote ${plan.categoryWrites.length} policy_categories and ${res.written} evidence row(s)`);
  }
  if (plan.problems.length) throw new Error(`${plan.problems.length} universe item(s) not identified`);
}
runCli(import.meta.url, main);
