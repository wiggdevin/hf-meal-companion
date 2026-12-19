/** Append-only repair of original pilot recipe identities. Default is a read-only dry run. */
import { pathToFileURL } from "node:url";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClientForSeedTarget } from "@/lib/server/admin";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { pilotSrLegacySource } from "@/lib/recipe-catalog/pilot-sr-legacy";
import { resolvePilotCatalogRevisions, type PilotCatalogIdentity } from "@/lib/server/recipe-pilot-identity";
import { resolveSeedTarget } from "./seed-recipe-catalog";

type Root = { id: string; slug: string; current_revision_id: string | null; source_revision: string; publication_state: string };
type Revision = {
  id: string; recipe_id: string; rev: number; name: string; cuisine: string | null; dish_tags: string[];
  active_minutes: number | null; total_minutes: number | null; effort: string; servings: number;
  yield_grams: number | null; yield_status: string; min_serving_fraction: number; max_serving_fraction: number;
  nutrition_per_serving: unknown;
};
type Item = {
  recipe_revision_id: string; seq: number; name: string; food_ref_id: string | null; food_revision_id: number | null;
  food_db_id: string | null; quantity: number; unit: string; grams: number | null; state: string; required: boolean;
  purchase_grams: number | null; purchase_conversion_status: string; nutrition: unknown; allergen_evidence: unknown;
};
type Step = { recipe_revision_id: string; seq: number; instruction: string };
export type Snapshot = {
  roots: Root[]; revisions: Revision[]; items: Item[]; steps: Step[];
  seals: Set<string>; identities: Map<string, PilotCatalogIdentity>; refs: Map<number, string>;
};
export type Repair = {
  root: Root; current: Revision; items: Item[]; steps: Step[]; missing: number;
  pending?: { revision: Revision; hasItems: boolean; hasSteps: boolean };
};

const n = (v: number | null) => (v === null ? null : Number(v));
const fail: (slug: string, msg: string) => never = (slug, msg) => { throw new Error(`Pilot ${slug} ${msg}`); };
const revFields = ({ id: _i, recipe_id: _r, rev: _v, ...f }: Revision) => ({
  ...f, servings: Number(f.servings), yield_grams: n(f.yield_grams),
  min_serving_fraction: Number(f.min_serving_fraction), max_serving_fraction: Number(f.max_serving_fraction),
});
const itemFields = ({ recipe_revision_id: _r, ...f }: Item) =>
  ({ ...f, quantity: Number(f.quantity), grams: n(f.grams), purchase_grams: n(f.purchase_grams) });
const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon) : v && typeof v === "object"
  ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, canon(x)])) : v;
const same = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

async function readRows<T>(db: SupabaseClient, table: string, select: string, col: string, vals: readonly (string | number)[]) {
  if (!vals.length) return [] as T[];
  const { data, error } = await db.from(table).select(select).in(col, [...vals]);
  if (error) throw new Error(`${table} read failed: ${error.message}`);
  return (data ?? []) as T[];
}

async function snapshot(db: SupabaseClient): Promise<Snapshot> {
  const roots = (await readRows<Root>(db, "recipe_catalog", "id,slug,current_revision_id,source_revision,publication_state",
    "slug", pilotRecipes().map((r) => r.recipeId))).filter((r) => r.source_revision === "original-pilot-v1");
  const revisions = await readRows<Revision>(db, "recipe_catalog_revisions", "*", "recipe_id", roots.map((r) => r.id));
  const revIds = revisions.map((r) => r.id);
  const [items, steps, sealRows] = await Promise.all([
    readRows<Item>(db, "recipe_catalog_items", "*", "recipe_revision_id", revIds),
    readRows<Step>(db, "recipe_catalog_steps", "*", "recipe_revision_id", revIds),
    readRows<{ recipe_revision_id: string }>(db, "recipe_catalog_seals", "recipe_revision_id", "recipe_revision_id", revIds),
  ]);
  const ids = [...new Set(items.map((i) => i.food_db_id).filter((id): id is string => id !== null))];
  const identities = await resolvePilotCatalogRevisions(db, ids);
  const catIds = [...new Set([...identities.values()].map((i) => i.catalogFoodId))];
  const refs = new Map<number, string>();
  for (const r of await readRows<{ id: string; catalog_food_id: number; kind: string }>(
    db, "food_refs", "id,catalog_food_id,kind", "catalog_food_id", catIds)) {
    if (r.kind !== "catalog") throw new Error("Pilot food reference is not catalog-owned");
    if (refs.has(r.catalog_food_id)) throw new Error("Duplicate pilot catalog food reference");
    refs.set(r.catalog_food_id, r.id);
  }
  return { roots, revisions, items, steps, seals: new Set(sealRows.map((r) => r.recipe_revision_id)), identities, refs };
}

function mappedItem(item: Item, nextId: string, state: Snapshot): Item {
  const id = state.identities.get(item.food_db_id!), ref = id && state.refs.get(id.catalogFoodId);
  if (!id || !ref) throw new Error(`Pilot identity unavailable for ${item.food_db_id}`);
  return { ...item, recipe_revision_id: nextId, food_ref_id: ref, food_revision_id: id.revisionId };
}

export function planRepair(state: Snapshot) {
  const repairs: Repair[] = [], missingCatalog = new Set<string>(), missingRefs = new Set<number>();
  let alreadyMapped = 0;
  for (const root of state.roots) {
    if (root.publication_state !== "published" || !root.current_revision_id) continue;
    const history = state.revisions.filter((r) => r.recipe_id === root.id);
    const current = history.find((r) => r.id === root.current_revision_id) ?? fail(root.slug, "has no current revision");
    const future = history.filter((r) => r.rev > current.rev);
    if (future.length > 1 || (future.length === 1 && future[0].rev !== current.rev + 1)) {
      fail(root.slug, "has multiple or changed future revisions; stop for review");
    }
    const pending = future[0];
    if (pending && (state.seals.has(pending.id) || !same(revFields(current), revFields(pending)))) {
      fail(root.slug, "has a sealed or inconsistent pending revision");
    }
    const items = state.items.filter((i) => i.recipe_revision_id === current.id);
    const steps = state.steps.filter((s) => s.recipe_revision_id === current.id);
    if (!items.length || !steps.length) fail(root.slug, "has incomplete content");
    let missing = 0;
    for (const item of items) {
      const dbId = item.food_db_id;
      if (!dbId || !pilotSrLegacySource(dbId)) fail(root.slug, `has unreviewed food identity at line ${item.seq}`);
      const id = state.identities.get(dbId);
      if (!id) { missingCatalog.add(dbId); continue; }
      const ref = state.refs.get(id.catalogFoodId);
      if (!ref) {
        if (item.food_ref_id !== null) fail(root.slug, `has a food reference outside its catalog identity at line ${item.seq}`);
        missingRefs.add(id.catalogFoodId);
      }
      const { food_revision_id: fRev, food_ref_id: fRef } = item;
      if (fRev !== null && fRev !== id.revisionId) fail(root.slug, `has conflicting catalog revision at line ${item.seq}`);
      if (fRef !== null && ref && fRef !== ref) fail(root.slug, `has conflicting food reference at line ${item.seq}`);
      if (fRev === null || fRef === null) missing++; else alreadyMapped++;
    }
    if (!missing && pending) fail(root.slug, "has an unexpected pending revision");
    if (!missing) continue;
    const pItems = pending ? state.items.filter((i) => i.recipe_revision_id === pending.id) : [];
    const pSteps = pending ? state.steps.filter((s) => s.recipe_revision_id === pending.id) : [];
    if (pItems.length && !missingCatalog.size && !missingRefs.size && (pItems.length !== items.length || pItems.some((row) => {
      const orig = items.find((i) => i.seq === row.seq);
      return !orig || !same(itemFields(row), itemFields(mappedItem(orig, pending!.id, state)));
    }))) fail(root.slug, "has inconsistent pending items");
    if (pSteps.length && (pSteps.length !== steps.length || pSteps.some((r) =>
      !steps.some((s) => s.seq === r.seq && s.instruction === r.instruction)))) fail(root.slug, "has inconsistent pending steps");
    repairs.push({ root, current, items, steps, missing,
      ...(pending ? { pending: { revision: pending, hasItems: !!pItems.length, hasSteps: !!pSteps.length } } : {}) });
  }
  return { repairs, missingCatalog: [...missingCatalog], missingRefs: [...missingRefs], alreadyMapped };
}

export async function appendRevision(db: SupabaseClient, r: Repair, state: Snapshot): Promise<void> {
  let nextId = r.pending?.revision.id;
  if (!nextId) {
    const res = await db.from("recipe_catalog_revisions")
      .insert({ recipe_id: r.root.id, rev: r.current.rev + 1, ...revFields(r.current) }).select("id").single();
    if (res.error || !res.data) throw new Error(`Could not append revision for ${r.root.slug}`);
    nextId = res.data.id as string;
  }
  if (!r.pending?.hasItems) {
    const rows = r.items.map((i) => ({ recipe_revision_id: nextId, ...itemFields(mappedItem(i, nextId!, state)) }));
    if ((await db.from("recipe_catalog_items").insert(rows)).error) throw new Error(`Could not copy items for ${r.root.slug}`);
  }
  if (!r.pending?.hasSteps) {
    const rows = r.steps.map((s) => ({ recipe_revision_id: nextId, seq: s.seq, instruction: s.instruction }));
    if ((await db.from("recipe_catalog_steps").insert(rows)).error) throw new Error(`Could not copy steps for ${r.root.slug}`);
  }
  const sw = await db.from("recipe_catalog").update({ current_revision_id: nextId })
    .eq("id", r.root.id).eq("current_revision_id", r.current.id).eq("publication_state", "published").select("id");
  if (sw.error || sw.data?.length !== 1) throw new Error(`Could not switch ${r.root.slug}; old revision stays current`);
}

export async function repair(args: string[], env: Record<string, string | undefined>) {
  const allowed = new Set(["--production", "--write", "--dry-run"]);
  if (args.some((a) => !allowed.has(a) && !a.startsWith("--confirm-project-ref="))
    || (args.includes("--write") && args.includes("--dry-run"))) {
    throw new Error("Use --dry-run (default) or --write with an explicit target");
  }
  const target = resolveSeedTarget(args.length ? args : ["--dry-run"], env);
  const db = adminClientForSeedTarget(target, env);
  let state = await snapshot(db), plan = planRepair(state);
  const sum = () => ({
    target: target.mode, checked: state.items.length, repairableRecipes: plan.repairs.length,
    repairableItems: plan.repairs.reduce((s, r) => s + r.missing, 0), alreadyMapped: plan.alreadyMapped,
    missingCatalog: plan.missingCatalog, missingRefs: plan.missingRefs.length,
  });
  if (!args.includes("--write")) return { ...sum(), updatedRecipes: 0, createdRefs: 0, writes: 0 };
  if (plan.missingCatalog.length) throw new Error(`Missing reviewed catalog identities: ${plan.missingCatalog.join(", ")}`);
  const createdRefs = plan.missingRefs.length;
  if (createdRefs) {
    const res = await db.from("food_refs").insert(plan.missingRefs.map((id) => ({ kind: "catalog", catalog_food_id: id })));
    if (res.error) throw new Error("Could not create shared catalog food references; rerun dry-run");
    state = await snapshot(db); plan = planRepair(state);
  }
  if (plan.missingCatalog.length || plan.missingRefs.length) throw new Error("Catalog identities changed during repair; stop for review");
  const before = sum();
  let appended = 0;
  for (const r of plan.repairs) { await appendRevision(db, r, state); appended += r.items.length + r.steps.length + 2; }
  return { ...before, updatedRecipes: plan.repairs.length, createdRefs, writes: appended + createdRefs };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  repair(process.argv.slice(2), process.env).then((r) => process.stdout.write(`${JSON.stringify(r)}\n`))
    .catch((e) => { process.stderr.write(`Repair stopped: ${String(e)}\n`); process.exitCode = 1; });
}
