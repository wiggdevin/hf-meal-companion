/** One-time star-to-Favored merge (`favorites_foods` -> `set_food_membership(..., 'eats')`). Never overrides Avoid. */
import { fileURLToPath } from "node:url";
import type { SupabaseClient } from "@supabase/supabase-js";
import { baseFoodName } from "@/lib/foods/base-name";
// Must stay free of `server-only` imports so plain `tsx` can run this CLI (tested by star-to-favored-cli.test.ts).
import { adminClient } from "@/lib/server/admin";
import { readByIdBatches } from "@/lib/server/date-chunks";
import { fetchAllRows } from "@/lib/server/paged-read";
import { assertWriteTarget as assertAuditWriteTarget } from "@/scripts/food-membership-audit";

const PRODUCTION_REF = "fivatgdpuenszxxnijpc";
const FOREIGN: unique symbol = Symbol("foreign");
type RefName = string | typeof FOREIGN | null;
type StarRow = { user_id: string; food_ref_id: string };
type RefRow = { id: string; kind: string; catalog_food_id: number | null; user_food_id: string | null };
type Mark = { status: "eats" | "avoid" | null; rev: number };
export type StarPlanEntry = { userId: string; family: string; status: "eats" | "avoid" | null; rev: number };
export type StarPlan = { entries: StarPlanEntry[]; skippedForeign: number; skippedUnreadable: number };
export type StarMergeReport = {
  starredRows: number; pairs: number; toFavor: number; alreadyFavored: number;
  skippedAvoid: number; skippedForeign: number; skippedUnreadable: number;
};

const msg = (e: unknown): string => e instanceof Error ? e.message
  : typeof (e as { message?: unknown } | null)?.message === "string" ? String((e as { message: string }).message) : String(e);
const check = (ok: boolean, err: string): void => { if (!ok) throw new Error(err); };
const must = async (q: PromiseLike<{ error: { message: string } | null }>) => {
  const { error } = await q;
  check(!error, error?.message ?? "");
};
const selectAll = async <T>(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> => {
  const { data, error } = await q; if (error) throw new Error(msg(error)); return (data ?? []) as T[];
};

export function assertWriteTarget(argv: readonly string[], url: string | undefined): void {
  try { assertAuditWriteTarget(argv.map((a) => (a === "--commit" ? "--fix" : a === "--fix" ? "" : a)), url); }
  catch (e) { throw new Error(msg(e).replaceAll("--fix", "--commit")); }
}

const allStars = (db: SupabaseClient) => fetchAllRows<StarRow>((from, to) =>
  db.from("favorites_foods").select("user_id,food_ref_id").is("deleted_at", null).order("user_id").order("food_ref_id").range(from, to));

/** Owner-scoped ref names; foreign user foods return FOREIGN (id-only probe, never name). */
async function refNamesFor(db: SupabaseClient, owner: string, refIds: readonly string[], includeDeleted = false) {
  const out = new Map<string, RefName>();
  if (!refIds.length) return out;
  const refs = await readByIdBatches(refIds, (b) => selectAll<RefRow>(
    db.from("food_refs").select("id,kind,catalog_food_id,user_food_id").in("id", b)));
  const userIds = refs.flatMap((r) => r.kind === "user" && r.user_food_id ? [r.user_food_id] : []);
  const catIds = refs.flatMap((r) => r.kind === "catalog" && r.catalog_food_id !== null ? [r.catalog_food_id] : []);
  const [ownFoods, catalog] = await Promise.all([
    readByIdBatches(userIds, (b) => {
      const own = db.from("user_foods").select("id,name").eq("user_id", owner);
      return selectAll<{ id: string; name: string }>((includeDeleted ? own : own.is("deleted_at", null)).in("id", b));
    }),
    readByIdBatches(catIds, (b) => selectAll<{ catalog_food_id: number; description: string }>(
      db.from("catalog_food_revisions").select("catalog_food_id,description").in("catalog_food_id", b).eq("is_active", true))),
  ]);
  const byUser = new Map(ownFoods.map((f) => [f.id, f.name]));
  const byCat = new Map(catalog.map((f) => [Number(f.catalog_food_id), f.description]));
  const foreign = new Set((await readByIdBatches(userIds.filter((id) => !byUser.has(id)), (b) =>
    selectAll<{ id: string; user_id: string }>(db.from("user_foods").select("id,user_id").in("id", b))))
    .filter((f) => f.user_id !== owner).map((f) => f.id));
  for (const r of refs) {
    const u = r.user_food_id;
    out.set(r.id, r.kind === "user" ? (u && foreign.has(u) ? FOREIGN : (u ? byUser.get(u) : undefined) ?? null)
      : r.kind === "catalog" && r.catalog_food_id !== null ? byCat.get(Number(r.catalog_food_id)) ?? null : null);
  }
  return out;
}

async function membershipMarks(db: SupabaseClient, owner: string, families: readonly string[]): Promise<Map<string, Mark>> {
  const rows = await readByIdBatches([...families], (b) => selectAll<{ name_norm: string; status: string | null; rev: unknown }>(
    db.from("food_membership_revisions").select("name_norm,status,rev").eq("user_id", owner).in("name_norm", b)));
  return new Map(rows.map((r) => {
    const rev = Number(r.rev);
    check(Number.isSafeInteger(rev) && rev >= 0, "malformed food membership revision");
    return [r.name_norm, { status: r.status === "eats" || r.status === "avoid" ? r.status : null, rev }];
  }));
}

/** Reads every Avoid pref (uncapped; includes soft-deleted user foods to match `_favor_family_avoided`). */
async function avoidedFamilies(db: SupabaseClient, owner: string): Promise<Set<string>> {
  const prefs = await fetchAllRows<{ food_ref_id: string }>((from, to) => db.from("user_food_prefs")
    .select("food_ref_id").eq("user_id", owner).eq("status", "avoid").order("food_ref_id").range(from, to));
  const names = await refNamesFor(db, owner, prefs.map((p) => p.food_ref_id), true);
  return new Set([...names.values()].map((n) => n && n !== FOREIGN ? baseFoodName(n) : "").filter(Boolean));
}

export async function planStarMerge(db: SupabaseClient): Promise<StarPlan> {
  const byOwner = new Map<string, string[]>();
  for (const s of await allStars(db)) (byOwner.get(s.user_id) ?? byOwner.set(s.user_id, []).get(s.user_id)!).push(s.food_ref_id);
  const plan: StarPlan = { entries: [], skippedForeign: 0, skippedUnreadable: 0 };
  for (const [owner, refIds] of [...byOwner].sort(([a], [b]) => a.localeCompare(b))) {
    const names = await refNamesFor(db, owner, refIds), families = new Set<string>();
    for (const refId of refIds) {
      const n = names.get(refId) ?? null;
      if (n === FOREIGN) { plan.skippedForeign++; continue; }
      const family = n ? baseFoodName(n) : "";
      if (!family) { plan.skippedUnreadable++; continue; }
      families.add(family);
    }
    if (!families.size) continue;
    const sorted = [...families].sort();
    const [marks, avoided] = await Promise.all([membershipMarks(db, owner, sorted), avoidedFamilies(db, owner)]);
    for (const family of sorted) {
      const m = marks.get(family);
      plan.entries.push({ userId: owner, family, rev: m?.rev ?? 0,
        status: m?.status === "avoid" || avoided.has(family) ? "avoid" : m?.status ?? null });
    }
  }
  return plan;
}

export const summarize = (p: StarPlan, starredRows: number): StarMergeReport => ({
  starredRows, pairs: p.entries.length,
  toFavor: p.entries.filter((e) => e.status === null).length,
  alreadyFavored: p.entries.filter((e) => e.status === "eats").length,
  skippedAvoid: p.entries.filter((e) => e.status === "avoid").length,
  skippedForeign: p.skippedForeign, skippedUnreadable: p.skippedUnreadable,
});

export async function commitStarMerge(db: SupabaseClient, plan: StarPlan): Promise<number> {
  let written = 0;
  for (const e of plan.entries) {
    if (e.status !== null) continue;
    const { error } = await db.rpc("set_food_membership",
      { p_user: e.userId, p_name_norm: e.family, p_status: "eats", p_note: null, p_rev: e.rev + 1 });
    if (error) throw new Error(`star merge failed for ${e.userId}/${e.family}: ${msg(error)}`);
    written++;
  }
  return written;
}

async function report(db: SupabaseClient): Promise<StarMergeReport> {
  const [{ count }, plan] = await Promise.all([
    db.from("favorites_foods").select("user_id", { count: "exact", head: true }).is("deleted_at", null)
      .then((r) => ({ count: r.count ?? 0 })),
    planStarMerge(db),
  ]);
  return summarize(plan, count);
}

async function seedFoods(db: SupabaseClient, userId: string, names: readonly string[]): Promise<string[]> {
  const foods = names.map((name) => ({ id: crypto.randomUUID(), user_id: userId, name, kind: "custom", per_100g: {}, allergen_tags: [] }));
  await must(db.from("user_foods").insert(foods));
  const refs = foods.map((f) => ({ id: crypto.randomUUID(), kind: "user", user_food_id: f.id }));
  await must(db.from("food_refs").insert(refs));
  return refs.map((r) => r.id);
}

async function branchCheck(db: SupabaseClient): Promise<void> {
  const url = process.env.SUPABASE_URL ?? "";
  check(!url.includes(PRODUCTION_REF), `--branch-check refuses production project ${PRODUCTION_REF}`);
  check(Boolean(url), "--branch-check needs SUPABASE_URL pointed at the current branch");
  const s = crypto.randomUUID().slice(0, 8);
  const mk = async (tag: string) => {
    const email = `star-merge-${tag}@example.invalid`, password = crypto.randomUUID();
    const r = await db.auth.admin.createUser({ email, password, email_confirm: true });
    if (r.error || !r.data.user) throw new Error(r.error?.message ?? "test user missing");
    return r.data.user.id;
  };
  const [userId, otherId] = await Promise.all([mk(s), mk(`${s}-other`)]);
  try {
    const first_opened_at = new Date().toISOString();
    await must(db.from("user_settings").insert([userId, otherId].map((user_id) => ({ user_id, first_opened_at }))));
    const names = [`star merge favor ${s}`, `star merge eats ${s}`, `star merge avoid ${s}`];
    const [refs, [foreignRef]] = await Promise.all([seedFoods(db, userId, names), seedFoods(db, otherId, [`star merge foreign ${s}`])]);
    for (const [name, status] of [[names[1], "eats"], [names[2], "avoid"]] as const) {
      await must(db.rpc("set_food_membership", { p_user: userId, p_name_norm: name, p_status: status, p_note: null, p_rev: 1 }));
    }
    await must(db.from("favorites_foods").insert([...refs, foreignRef].map((ref, i) => ({
      user_id: userId, food_ref_id: ref, sort: i, deleted_at: null }))));
    const own = (p: StarPlan): StarPlan => ({ ...p, entries: p.entries.filter((e) => e.userId === userId) });
    const first = own(await planStarMerge(db));
    check(first.entries.length === 3, `expected 3 plan entries, found ${first.entries.length}`);
    check(first.skippedForeign >= 1, "the foreign star was not skipped");
    check(!first.entries.some((e) => e.family.includes("foreign")), "the foreign star's family reached the plan");
    check((await commitStarMerge(db, first)) === 1, "expected 1 write on the first run");
    const after = await membershipMarks(db, userId, names.map(baseFoodName));
    check(after.get(baseFoodName(names[0]))?.status === "eats", "the neutral star was not favored");
    check(after.get(baseFoodName(names[2]))?.status === "avoid", "the star merge overrode an Avoid mark");
    check((await commitStarMerge(db, own(await planStarMerge(db)))) === 0, "expected 0 writes on the second run");
    console.log("star merge --branch-check: 1 favored, 1 already-favored skipped, 1 avoid skipped, "
      + "1 foreign star skipped, second run converged with 0 writes");
  } finally {
    for (const id of [userId, otherId]) {
      const rem = await db.auth.admin.deleteUser(id);
      if (rem.error) console.warn(`star merge branch-check cleanup failed: ${rem.error.message}`);
    }
  }
}

export async function main(argv: string[]): Promise<void> {
  const unknown = argv.filter((a) => !["--commit", "--branch-check", "--production"].includes(a));
  check(!unknown.length, `unknown argument: ${unknown.join(", ")}`);
  assertWriteTarget(argv, process.env.SUPABASE_URL);
  const db = adminClient();
  if (argv.includes("--branch-check")) return branchCheck(db);
  console.log(`before: ${JSON.stringify(await report(db))}`);
  if (!argv.includes("--commit")) return;
  console.log(`star merge wrote ${await commitStarMerge(db, await planStarMerge(db))} new Favored mark(s)`);
  console.log(`after: ${JSON.stringify(await report(db))}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((e) => { console.error(msg(e)); process.exitCode = 1; });
}
