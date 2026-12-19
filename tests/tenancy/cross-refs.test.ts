// Refuses any non-local database before anything else runs (review r8).
import "./local-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, adminClient, ensureUser, userClient, type TestUser } from "../helpers/supabase";
import { crossRefs } from "./catalog";
import type { Fixture } from "./fixtures";
import declaredRefs from "./cross-refs.json";
import manifest from "./table-ops.json";
import { build, clear, find, purge, seed } from "./seed";

type Case = "insert" | "update" | "underB";
type Declared = { writer: "user" | "service_role"; align?: Record<string, string>;
  insertOnly?: boolean; holes?: Case[]; reason?: string; notProven?: string };
type Outcome = { error: string | null; persisted: boolean };
const refs = declaredRefs as Record<string, Declared>;
const tables = manifest as Record<string, { seed: string; ops: string[] }>;
const seeds = Object.fromEntries(Object.entries(tables).map(([t, v]) => [t, v.seed]));
const HAS_USER_ID = new Set(["coach_messages", "duplicate_groups", "favorites_foods", "favorites_recipes",
  "health_samples", "health_workouts", "ingest_events", "media_objects", "target_proposals",
  "training_import_links", "user_food_prefs", "workout_tracks"]);
const pointAt = (f: Fixture, col: string, target: Fixture, align: Record<string, string> = {}): Fixture => ({
  ...f, row: { ...f.row, ...Object.fromEntries(Object.entries(align).map(([m, t]) => [m, target.row[t]])), [col]: target.match.id },
  match: col in f.match ? { ...f.match, [col]: target.match.id } : f.match, });
async function attempt(c: SupabaseClient, f: Fixture, op: "insert" | "update", col: string, id: unknown): Promise<Outcome> {
  await clear(f);
  if (op === "insert") return { error: (await c.from(f.table).insert(f.row)).error?.message ?? null,
    persisted: (await find(f))?.[col] === id };
  const seeded = await adminClient().from(f.table).insert(f.row);
  if (seeded.error) throw new Error(`seed ${f.table}: ${seeded.error.message}`);
  const { error } = await c.from(f.table).update({ [col]: id }).match(f.match);
  const moved = col in f.match ? { ...f, match: { ...f.match, [col]: id } } : f;
  return { error: error?.message ?? null, persisted: (await find(moved))?.[col] === id };
}
describe.skipIf(!HAS_DB)("cross-account references are declared", () => {
  it("matches catalog, user-written ops exist, and open/unproven entries state reasons", () => {
    expect(crossRefs().map((r) => `${r.table}.${r.column}`).sort()).toEqual(Object.keys(refs).sort());
    expect(Object.entries(refs).filter(([key, v]) => {
      if (v.writer !== "user") return false;
      const ops = tables[key.split(".")[0]].ops;
      return v.insertOnly ? !ops.includes("insert") || ops.includes("update") : !["insert", "update"].every((o) => ops.includes(o));
    }).map(([k]) => k)).toEqual([]);
    expect(Object.entries(refs).filter(([, v]) => ((v.holes?.length ?? 0) > 0 && (v.reason ?? "").length < 20)
      || (v.notProven !== undefined && v.notProven.length < 20)).map(([k]) => k)).toEqual([]);
  });
});
describe.skipIf(!HAS_BRANCH || !HAS_DB)("no row points at another account's row", () => {
  let [a, b, asA] = [{} as TestUser, {} as TestUser, {} as SupabaseClient];
  beforeAll(async () => {
    [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
    await purge([a.id, b.id]);
    asA = await userClient(a);
  });
  afterAll(async () => { await purge([a.id, b.id]); });
  const check = (key: string, c: Case, name: string, run: () => Promise<Outcome>) => {
    const hole = refs[key]?.holes?.includes(c);
    it(hole ? `KNOWN HOLE (${refs[key]?.reason}): ${name} — the write succeeds today` : name, async () => {
      const outcome = await run();
      if (hole) { expect(outcome).toEqual({ error: null, persisted: true }); return; }
      expect(outcome.persisted).toBe(false);
      if (refs[key]?.writer !== "service_role") return;
      const [table, col] = key.split(".");
      const pattern = key === "recipe_plan_selections.target_revision_id"
        ? /foreign key constraint "recipe_plan_selections_target_owner_fk"/
        : key === "coach_messages.thread_id" ? /cross_account_reference: coach_messages\.(?:user_id|thread_id)\b/
          : new RegExp(`cross_account_reference: ${table}\\.(?:[a-z_]+/)*${col}\\b`);
      expect(outcome.error ?? "").toMatch(pattern);
    });
  };
  for (const r of HAS_DB ? crossRefs() : []) {
    const [key, d] = [`${r.table}.${r.column}`, refs[`${r.table}.${r.column}`]];
    if (!d || d.notProven) continue;
    const [via, writer] = [d.writer === "user" ? "A" : "the service role", () => (d.writer === "user" ? asA : adminClient())];
    const [rowSeed, refSeed] = [seeds[r.table], seeds[r.references]];
    it(`${key}: CONTROL — ${via} can point A's row at A's own ${r.references}`, async () => {
      const own = await seed(refSeed, a.id);
      expect(await attempt(writer(), pointAt(await build(rowSeed, a.id), r.column, own, d.align), "insert", r.column, own.match.id))
        .toEqual({ error: null, persisted: true });
    });
    check(key, "insert", `${key}: ${via} cannot point A's new row at B's ${r.references}`, async () => {
      const tgt = await seed(refSeed, b.id);
      return attempt(writer(), pointAt(await build(rowSeed, a.id), r.column, tgt), "insert", r.column, tgt.match.id);
    });
    if (!d.insertOnly) check(key, "update", `${key}: ${via} cannot repoint A's row at B's ${r.references}`, async () => {
      const tgt = await seed(refSeed, b.id);
      return attempt(writer(), await build(rowSeed, a.id), "update", r.column, tgt.match.id);
    });
    if (d.writer === "user" && HAS_USER_ID.has(r.table)) {
      check(key, "underB", `${key}: A cannot file a row under B's user_id pointing at her ${r.references}`, async () => {
        const own = await seed(refSeed, a.id);
        return attempt(asA, pointAt(await build(rowSeed, b.id), r.column, own, d.align), "insert", r.column, own.match.id);
      });
    }
  }
  it("target revision owner is fixed after selection; write_target_proposal scopes to A", async () => {
    const adm = adminClient();
    const targetId = (await seed("recipe_plan_selections", a.id)).row.target_revision_id;
    expect((await adm.from("target_profiles").update({ user_id: b.id }).eq("id", targetId)).error?.message)
      .toContain('foreign key constraint "recipe_plan_selections_target_owner_fk"');
    expect((await adm.from("target_profiles").select("user_id").eq("id", targetId).single()).data?.user_id).toBe(a.id);
    const [mine, theirs] = await Promise.all([seed("expenditure_estimates", a.id), seed("expenditure_estimates", b.id)]);
    const propose = (est: unknown, week: string) => adm.rpc("write_target_proposal",
      { p_user_id: a.id, p_week_start: week, p_based_on_estimate_id: est, p_proposed: { kcalTrain: 2000 } });
    expect([(await propose(theirs.match.id, "2042-01-06")).error !== null,
      (await propose(mine.match.id, "2042-01-13")).error]).toEqual([true, null]);
    const rows = await adm.from("target_proposals").select("based_on_estimate_id")
      .eq("user_id", a.id).in("week_start", ["2042-01-06", "2042-01-13"]);
    expect([rows.error, rows.data]).toEqual([null, [{ based_on_estimate_id: mine.match.id }]]);
  });
});
