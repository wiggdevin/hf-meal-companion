// Refuses any non-local database before anything else runs (PR #247 review r9).
import "./local-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_BRANCH, ensureUser, resetUser, userClient, type TestUser } from "../helpers/supabase";
import { seedCatalogFood } from "../log/fixtures";
import { admin, hex, must, nextDate, one, seedOwned, type Owned } from "./xref-fixtures";

type Row = Record<string, unknown>;
type Ref = {
  name: string; table: string; column: string; target: (o: Owned) => string;
  row: (u: TestUser, o: Owned, ref: string | null, n: number) => Row;
  key: (r: Row) => Row; shared?: (c: string) => (string | null)[]; clientWrites?: false;
};
const uid = () => crypto.randomUUID();
const def = (name: string, target: Ref["target"], key: Ref["key"], row: Ref["row"], opts: Pick<Ref, "shared" | "clientWrites"> = {}) =>
  ({ name, table: name.split(".")[0], column: name.split(".")[1], target, key, row, ...opts });
const sample = (u: TestUser, source_id: string | null, ingest_event_id: string | null, n: number): Row => {
  const t = new Date(Date.UTC(2026, 10, 3, 0, n)).toISOString();
  return { id: crypto.randomUUID(), user_id: u.id, type: "step_count", value: n, unit: "count",
    source_id, ingest_event_id, start_time: t, end_time: t, tz: "UTC" };
};
const [idK, ucK] = [(r: Row) => ({ id: r.id }), (c: string) => (r: Row) => ({ user_id: r.user_id, [c]: r[c] })];
const [srv, srvN] = [{ clientWrites: false as const }, { clientWrites: false as const, shared: () => [null] }];
const defFood = (name: string, key: Ref["key"], row: Ref["row"]) => def(name, (o) => o.foodRef, key, row, { shared: (c) => [c] });
const defEntry = (name: string, key: Ref["key"], row: Ref["row"], shared?: Ref["shared"]) =>
  def(name, (o) => o.entry, key, row, shared ? { shared } : {});
const REFS: Ref[] = [
  defFood("log_items.food_ref_id", idK, (_u, o, ref, n) =>
    ({ id: uid(), entry_id: o.entry, seq: n, qty: 1, unit: "g", food_ref_id: ref, grams: 10, snapshot: {} })),
  defFood("favorites_meal_items.food_ref_id", (r) => ({ meal_id: r.meal_id, seq: r.seq }),
    (_u, o, ref, n) => ({ meal_id: o.meal, seq: n, food_ref_id: ref, grams: 10 })),
  defFood("recipe_items.food_ref_id", (r) => ({ recipe_revision_id: r.recipe_revision_id, seq: r.seq }),
    (_u, o, ref, n) => ({ recipe_revision_id: o.revision, seq: n, qty: 1, unit: "g", food_ref_id: ref, grams: 10 })),
  defFood("user_food_prefs.food_ref_id", ucK("food_ref_id"), (u, _o, ref) => ({ user_id: u.id, food_ref_id: ref, status: "eats" })),
  defFood("favorites_foods.food_ref_id", ucK("food_ref_id"), (u, _o, ref) => ({ user_id: u.id, food_ref_id: ref })),
  def("favorites_recipes.recipe_id", (o) => o.recipe, ucK("recipe_id"), (u, _o, ref) => ({ user_id: u.id, recipe_id: ref })),
  defEntry("duplicate_group_members.entry_id", (r) => ({ group_id: r.group_id, entry_id: r.entry_id }),
    (_u, o, ref) => ({ group_id: o.group, entry_id: ref })),
  defEntry("duplicate_groups.merged_into_entry_id", idK, (u, _o, ref) =>
    ({ id: uid(), user_id: u.id, local_date: "2026-11-03", slot: "meal1", fingerprint: hex(), merged_into_entry_id: ref }), () => [null]),
  defEntry("media_objects.entry_id", (r) => ({ path: r.path }), (u, _o, ref) =>
    ({ path: `media/${u.id}/${uid()}.jpg`, user_id: u.id, kind: "image", bytes: 1, entry_id: ref }), () => [null]),
  def("coach_messages.ai_call_id", (o) => o.aiCall, (r) => ({ thread_id: r.thread_id, seq: r.seq }),
    (u, o, ref, n) => ({ thread_id: o.thread, user_id: u.id, role: "assistant", seq: n, ai_call_id: ref }), srvN),
  def("ingest_events.source_id", (o) => o.source, idK,
    (u, _o, ref) => ({ id: uid(), user_id: u.id, status: "applied", source_id: ref, payload_hash: hex() }), srv),
  def("health_samples.source_id", (o) => o.source, idK, (u, _o, ref, n) => sample(u, ref, null, n), srv),
  def("health_samples.ingest_event_id", (o) => o.event, idK, (u, o, ref, n) => sample(u, o.source, ref, n), srvN),
  def("target_proposals.based_on_estimate_id", (o) => o.estimate, idK, (u, _o, ref) =>
    ({ id: uid(), user_id: u.id, proposed: {}, status: "rejected", week_start: nextDate(), based_on_estimate_id: ref }), srvN), ];
describe.skipIf(!HAS_BRANCH)("the database refuses rows that reference another account's rows", () => {
  let [a, b, asA] = [{} as TestUser, {} as TestUser, {} as SupabaseClient];
  let [ownA, ownB, catalogRef, seq] = [{} as Owned, {} as Owned, "", 100];
  const next = () => (seq += 1);
  const stored = async (r: Ref, row: Row) =>
    (await must(admin().from(r.table).select("*").match(r.key(row)).maybeSingle(), `read ${r.table}`)) as Row | null;
  const clear = async (r: Ref) => {
    let q = admin().from(r.table).delete().in(r.column, [r.target(ownA), r.target(ownB), catalogRef]);
    if (r.table === "ingest_events") q = q.not("id", "in", `(${ownA.event},${ownB.event})`);
    await must(q, `clear ${r.table}`);
  };
  beforeAll(async () => {
    [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
    await Promise.all([resetUser(a.id), resetUser(b.id)]);
    [asA, ownA, ownB] = await Promise.all([userClient(a), seedOwned(a, "a"), seedOwned(b, "b")]);
    catalogRef = (await seedCatalogFood(admin(), a.id,
      { sourceId: "p9-xref-rice", description: "Rice, xref", per100g: { energy_kcal: 130 } })).foodRefId;
  });
  afterAll(async () => {
    await Promise.all([resetUser(a.id), resetUser(b.id)]);
    await admin().from("media_objects").delete().in("user_id", [a.id, b.id]);
  });
  it.each(REFS)("$name: refuses cross-account writes, accepts same-owner and shared", async (r) => {
    const writer = r.clientWrites === false ? admin() : asA;
    for (const c of [writer, admin()]) {
      await clear(r);
      const bad = r.row(a, ownA, r.target(ownB), next());
      expect((await c.from(r.table).insert(bad)).error).not.toBeNull();
      expect(await stored(r, bad)).toBeNull();
    }
    await clear(r);
    const seedRow = r.row(a, ownA, r.target(ownA), next());
    await must(writer.from(r.table).insert(seedRow), `seed ${r.table}`);
    expect((await writer.from(r.table).update({ [r.column]: r.target(ownB) }).match(r.key(seedRow))).error).not.toBeNull();
    expect((await stored(r, seedRow))?.[r.column]).toBe(r.target(ownA));
    await clear(r);
    for (const ref of [r.target(ownA), ...(r.shared?.(catalogRef) ?? [])]) {
      const ok = r.row(a, ownA, ref, next());
      await must(writer.from(r.table).insert(ok), `insert ${r.table} → ${String(ref)}`);
      expect((await stored(r, ok))?.[r.column]).toBe(ref);
    }
  });
  it("coach_messages.user_id must match thread owner; plan_days has no client delete", async () => {
    const bad = { thread_id: ownA.thread, user_id: b.id, role: "user", seq: next(), content: "x" };
    expect((await asA.from("coach_messages").insert(bad)).error).not.toBeNull();
    expect(await must(admin().from("coach_messages").select("id").match({ thread_id: ownA.thread, seq: bad.seq }), "r")).toEqual([]);
    const own = { thread_id: ownA.thread, user_id: a.id, role: "user", seq: next(), content: "x" };
    await must(asA.from("coach_messages").insert(own), "seed message");
    expect((await asA.from("coach_messages").update({ user_id: b.id }).match({ thread_id: ownA.thread, seq: own.seq })).error)
      .not.toBeNull();
    expect((await one(admin().from("coach_messages").select("user_id")
      .match({ thread_id: ownA.thread, seq: own.seq }).single(), "read")).user_id).toBe(a.id);
    expect((await admin().from("coach_messages").insert(
      { thread_id: ownA.thread, user_id: b.id, role: "assistant", seq: next(), content: "x" })).error).not.toBeNull();
    await must(asA.from("plan_days").insert({ user_id: a.id, local_date: "2026-11-03" }), "seed plan day");
    await asA.from("plan_days").delete().match({ user_id: a.id, local_date: "2026-11-03" });
    expect(await must(admin().from("plan_days").select("local_date")
      .match({ user_id: a.id, local_date: "2026-11-03" }), "read plan day")).toHaveLength(1);
  });
  it("sync applies A/catalog ops and refuses ops referencing B's rows", async () => {
    for (const r of REFS) await clear(r);
    const op = (entity: string, entity_id: string, payload: Row) => asA.rpc("apply_sync_op", {
      p_user_id: a.id, p_op: { op_id: crypto.randomUUID(), entity, entity_id, kind: "create", base_rev: null,
        payload, client_ts: new Date().toISOString() } });
    const item = (ref: string) => ({ seq: 1, qty: 1, unit: "g", food_ref_id: ref, grams: 50 });
    const ops = (o: Owned, favRef: string, slot: string, extra?: Row[]): [string, string, Row][] => [
      ["user_food_prefs", o.foodRef, { status: "eats" }], ["favorites_foods", favRef, {}], ["favorites_recipes", o.recipe, {}],
      ["log_entries", crypto.randomUUID(), { eaten_at: "2026-11-03T12:00:00Z", tz: "UTC", local_date: "2026-11-03", slot,
        method: "search", items: [item(o.foodRef), ...(extra ?? [])] }],
      ["recipes", crypto.randomUUID(), { name: "xref", servings: extra ? 2 : 1, items: [item(o.foodRef), ...(extra ?? [])] }],
      ["favorites_meals", crypto.randomUUID(), { name: "xref meal", items: [{ seq: 1, food_ref_id: o.foodRef, grams: 20 }] }],
      ["duplicate_groups", crypto.randomUUID(), { local_date: "2026-11-03", slot: "meal1",
        fingerprint: Buffer.from(crypto.randomUUID()).toString("hex"), state: "merged", merged_into_entry_id: o.entry }], ];
    for (const [e, k, p] of ops(ownA, catalogRef, "meal2", [{ ...item(catalogRef), seq: 2 }])) {
      const { data, error } = await op(e, k, p);
      expect([e, error, (data as { status: string }).status]).toEqual([e, null, "applied"]);
    }
    for (const [e, k, p] of ops(ownB, ownB.foodRef, "meal3")) expect([e, (await op(e, k, p)).error?.code]).toEqual([e, "42501"]);
    expect(await must(admin().from("log_items").select("id").eq("food_ref_id", ownB.foodRef), "read log_items")).toEqual([]);
  });
});
