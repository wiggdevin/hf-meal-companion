// Phase 18 W2a: report, re-derive, or run a logged review of Jev-only allergen holds (never deletes).
import type { SupabaseClient } from "@supabase/supabase-js";
import { catalogWarmFood, type CatalogWarmRow } from "@/lib/foods/catalog-ingredients";
import { allergenKey, deriveEvidence, looksLikeCompleteList, textNames, type StoredAllergenEvidence } from "@/lib/policy/allergens";
import { JEV_EVIDENCE_SOURCE } from "@/lib/policy/allergen-holds";
import { adminClient } from "@/lib/server/admin";
import {
  infoLookupKey, loadFoodInfo, loadJevListedRows, redactedFoodKey, type EvidenceRow, type FoodInfo,
} from "@/scripts/allergen-evidence-repair";
import { assertWriteTarget, flagValue, runCli } from "./_root-a-cli";

export const REDERIVE_REVIEWER = "w2a-rederive";
export type HeldRow = EvidenceRow;
export type RederivePlan = { foodKey: string; allergen: string; userId: string | null; updatedAt: string };
export type ReviewInput = { ingredientsText: string | null; labelComplete: boolean;
  tags: readonly string[] | null; foodName: string | null };
export const isHeld = (r: Pick<EvidenceRow, "level" | "source">) => r.level === "listed" && r.source === JEV_EVIDENCE_SOURCE;

export function heldCountsByAllergen(rows: readonly EvidenceRow[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const r of rows) if (isHeld(r)) counts.set(allergenKey(r.allergen), (counts.get(allergenKey(r.allergen)) ?? 0) + 1);
  return Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b)));
}
export function deterministicallyListed(allergen: string, info: FoodInfo): boolean {
  const key = allergenKey(allergen);
  return (info.tags ?? []).some((t) => textNames(key, t)) || deriveEvidence(key, {
    ingredientsText: info.ingredientsText ?? null, labelComplete: false, tags: info.tags, foodName: info.foodName }).level === "listed";
}
export const planRederive = (rows: readonly EvidenceRow[], infoOf: (k: string) => FoodInfo | undefined): RederivePlan[] =>
  rows.flatMap((r) => {
    const info = isHeld(r) ? infoOf(r.food_key) : undefined;
    return info && deterministicallyListed(r.allergen, info)
      ? [{ foodKey: r.food_key, allergen: r.allergen, userId: r.user_id, updatedAt: r.updated_at }] : [];
  });
export function reviewReplacement(allergen: string, food: ReviewInput): StoredAllergenEvidence | null {
  const [key, derived] = [allergenKey(allergen), deriveEvidence(allergenKey(allergen), food)];
  if ((food.tags ?? []).some((t) => textNames(key, t)) || derived.level === "listed") {
    return { level: "listed", labelComplete: derived.labelComplete };
  }
  return derived.level === "not_listed" ? derived : null;
}
export function assertHoldsWriteTarget(argv: readonly string[], url: string | undefined): void {
  const [dryRun, hasRederive, hasReview] = [argv.includes("--dry-run"), argv.includes("--rederive"), argv.includes("--review")];
  if (dryRun && !hasReview) throw new Error("--dry-run only applies with --review");
  if (hasRederive && hasReview) throw new Error("--rederive and --review are separate runs");
  if (argv.includes("--production") && dryRun) throw new Error("--dry-run writes nothing; drop --production");
  assertWriteTarget(argv, url, { label: "", writes: hasRederive || (hasReview && !dryRun),
    optInMsg: "--production only applies with --rederive or --review" });
}
const firstRow = async <T>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T | undefined> => {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return (data as T[] | null)?.[0];
};
const updateHold = (admin: SupabaseClient, fk: string, allergen: string, userId: string | null,
  updatedAt: string, fields: Record<string, unknown>) => {
  const q = admin.from("food_allergen_evidence").update(fields, { count: "exact" }).eq("food_key", fk)
    .eq("allergen", allergen).eq("level", "listed").eq("source", JEV_EVIDENCE_SOURCE).eq("updated_at", updatedAt);
  return userId === null ? q.is("user_id", null) : q.eq("user_id", userId);
};
async function loadAndPlan(admin: SupabaseClient) {
  const rows = await loadJevListedRows(admin);
  const info = await loadFoodInfo(admin, rows);
  return { held: rows.filter(isHeld).length, rows, plan: planRederive(rows, (k) => info.get(infoLookupKey(k))) };
}
async function report(admin: SupabaseClient): Promise<void> {
  const { held, rows, plan } = await loadAndPlan(admin);
  const { count, error } = await admin.from("food_allergen_evidence")
    .select("food_key", { count: "exact", head: true }).not("reviewed_at", "is", null).neq("level", "listed");
  console.log(JSON.stringify({ heldTotal: held, heldByAllergen: heldCountsByAllergen(rows), rederivable: plan.length,
    releasedByReview: error ? `n/a (${error.message.slice(0, 120)})` : (count ?? "n/a (no count)") }));
}
async function rederive(admin: SupabaseClient): Promise<void> {
  const { held, plan } = await loadAndPlan(admin);
  let [updated, skipped] = [0, 0];
  for (const i of plan) {
    const now = new Date().toISOString();
    const { error, count } = await updateHold(admin, i.foodKey, i.allergen, i.userId, i.updatedAt,
      { source: "ingredients", reviewed_at: now, reviewed_by: REDERIVE_REVIEWER, updated_at: now });
    if (error) throw new Error(`rederive failed for ${redactedFoodKey(i.foodKey)}/${i.allergen}: ${error.message}`);
    if (count === 1) updated += 1; else skipped += 1;
  }
  console.log(JSON.stringify({ heldBefore: held, rederivable: plan.length, rederived: updated, skippedChangedSinceScan: skipped }));
}
const CAT_SELECT = "id,description,brand,category,prep_state,"
  + "catalog_ingredients(seq,name,raw_text,allergen_tags),catalog_portions(seq,description,is_default)";
type UserFoodRow = { id: string; name: string; ingredients_text: string | null; kind: string; allergen_tags: string[] | null; rev: number };
async function reviewInputFor(admin: SupabaseClient, foodKey: string): Promise<ReviewInput | null> {
  const cat = /^catalog_revision:([0-9]+)$/.exec(foodKey);
  if (cat) {
    const row = await firstRow<CatalogWarmRow>(admin.from("catalog_food_revisions").select(CAT_SELECT).eq("id", Number(cat[1])));
    if (!row) return null;
    const f = catalogWarmFood(row);
    return { ingredientsText: f.ingredientsText ?? null, labelComplete: f.labelComplete === true,
      tags: f.allergenTags ?? null, foodName: f.name };
  }
  const usr = /^user_food:([0-9a-f-]{36}):([0-9]+)$/i.exec(foodKey);
  const row = usr ? await firstRow<UserFoodRow>(
    admin.from("user_foods").select("id,name,ingredients_text,kind,allergen_tags,rev").eq("id", usr[1])) : undefined;
  if (!usr || !row || String(row.rev) !== usr[2]) return null;
  return { ingredientsText: row.ingredients_text, tags: row.allergen_tags, foodName: row.name,
    labelComplete: row.kind === "label_scan" && looksLikeCompleteList(row.ingredients_text) };
}
async function review(admin: SupabaseClient, argv: readonly string[]): Promise<void> {
  const dryRun = argv.includes("--dry-run");
  const [reviewer, foodKey, arg] = [flagValue(argv, "--reviewer")?.trim(), flagValue(argv, "--food-key"), flagValue(argv, "--allergen")];
  if (!foodKey || !arg || (!dryRun && !reviewer)) {
    throw new Error("--review needs --reviewer <name> --food-key <key> --allergen <key> (--dry-run needs no reviewer)");
  }
  const allergen = allergenKey(arg);
  const row = await firstRow<EvidenceRow>(admin.from("food_allergen_evidence")
    .select("food_key,allergen,level,label_complete,source,user_id,updated_at").eq("food_key", foodKey).eq("allergen", allergen));
  if (!row || !isHeld(row)) throw new Error(`no hold for ${redactedFoodKey(foodKey)}/${allergen}`);
  const input = await reviewInputFor(admin, foodKey);
  const rep = input ? reviewReplacement(allergen, input) : null;
  const base = { foodKey: redactedFoodKey(foodKey), allergen };
  if (!rep) return console.log(JSON.stringify({ ...base, result: "stays_held", reason: "no deterministic evidence for this revision" }));
  if (dryRun) return console.log(JSON.stringify({ ...base, result: "would_review", level: rep.level, dryRun: true }));
  const now = new Date().toISOString();
  const res = await updateHold(admin, foodKey, allergen, row.user_id, row.updated_at, {
    level: rep.level, label_complete: rep.labelComplete, source: rep.labelComplete ? "label" : "ingredients",
    reviewed_at: now, reviewed_by: reviewer, updated_at: now });
  if (res.error) throw new Error(res.error.message);
  if (res.count !== 1) throw new Error("the row changed since it was read; nothing was reviewed");
  console.log(JSON.stringify({ ...base, result: "reviewed", level: rep.level, reviewer }));
}
export async function main(argv: string[]): Promise<void> {
  const [flags, valued] = [new Set(["--rederive", "--review", "--dry-run", "--production"]),
    new Set(["--reviewer", "--food-key", "--allergen"])];
  for (let i = 0; i < argv.length; i += 1) {
    if (valued.has(argv[i])) i += 1;
    else if (!flags.has(argv[i])) throw new Error(`unknown argument: ${argv[i]}`);
  }
  assertHoldsWriteTarget(argv, process.env.SUPABASE_URL);
  const admin = adminClient();
  return argv.includes("--rederive") ? rederive(admin) : argv.includes("--review") ? review(admin, argv) : report(admin);
}
runCli(import.meta.url, main);
