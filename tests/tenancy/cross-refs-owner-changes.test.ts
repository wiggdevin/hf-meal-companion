// Refuses any non-local database before anything else runs (PR #247 review r9).
import "./local-only";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_BRANCH, ensureUser, resetUser, type TestUser } from "../helpers/supabase";
import { admin, hex, must, one, seedOwned, seedSource, type Owned } from "./xref-fixtures";

const PARENTS: [string, (o: Owned) => string][] = [
  ["user_foods", (o) => o.userFood], ["log_entries", (o) => o.entry], ["recipes", (o) => o.recipe],
  ["favorites_meals", (o) => o.meal], ["duplicate_groups", (o) => o.group], ["coach_threads", (o) => o.thread],
  ["ai_calls", (o) => o.aiCall], ["health_sources", (o) => o.source], ["ingest_events", (o) => o.event],
  ["expenditure_estimates", (o) => o.estimate], ];
const col = async (table: string, key: string, val: string, field: string) =>
  (await one(admin().from(table).select(field).eq(key, val).single(), `read ${table}`) as Record<string, unknown>)[field];

describe.skipIf(!HAS_BRANCH)("a referenced parent cannot change owner", () => {
  let [a, b] = [{} as TestUser, {} as TestUser];
  let [ownA, ownB] = [{} as Owned, {} as Owned];
  beforeAll(async () => {
    [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
    await Promise.all([resetUser(a.id), resetUser(b.id)]);
    [ownA, ownB] = await Promise.all([seedOwned(a, "a"), seedOwned(b, "b")]);
  });
  afterAll(async () => {
    await admin().from("media_objects").delete().in("user_id", [a.id, b.id]);
    await Promise.all([resetUser(a.id), resetUser(b.id)]);
  });

  it.each(PARENTS)("%s: refuses moving A's row to B, allows writing same owner back", async (table, getId) => {
    expect((await admin().from(table).update({ user_id: b.id }).eq("id", getId(ownA))).error?.code).toBe("42501");
    expect(await col(table, "id", getId(ownA), "user_id")).toBe(a.id);
    await must(admin().from(table).update({ user_id: a.id }).eq("id", getId(ownA)), `same-owner ${table}`);
  });
  it("food_refs and recipe_revisions cannot be re-parented to B's row", async () => {
    expect((await admin().from("food_refs").update({ user_food_id: ownB.userFood }).eq("id", ownA.foodRef)).error).not.toBeNull();
    expect(await col("food_refs", "id", ownA.foodRef, "user_food_id")).toBe(ownA.userFood);
    expect((await admin().from("recipe_revisions").update({ recipe_id: ownB.recipe }).eq("id", ownA.revision)).error?.code)
      .toBe("42501");
  });
  it("ordinary service-role updates and parent deletes still cascade or clear children", async () => {
    for (const [t, patch, id] of [["log_entries", { note: "edited" }, ownA.entry], ["recipes", { name: "renamed" }, ownA.recipe],
      ["coach_threads", { title: "t" }, ownA.thread], ["health_sources", { revoked_at: new Date().toISOString() }, ownA.source],
    ] as const) await must(admin().from(t).update(patch).eq("id", id), t);
    const [own, item, path] = [await seedOwned(a, "del"), crypto.randomUUID(), `media/${a.id}/${crypto.randomUUID()}.jpg`];
    await must(admin().from("log_items").insert({ id: item, entry_id: own.entry, seq: 1, qty: 1, unit: "g",
      food_ref_id: own.foodRef, grams: 1, snapshot: {} }), "item");
    await must(admin().from("duplicate_group_members").insert({ group_id: own.group, entry_id: own.entry }), "member");
    await must(admin().from("media_objects").insert({ path, user_id: a.id, kind: "image", bytes: 1, entry_id: own.entry }), "media");
    await must(admin().from("favorites_recipes").insert({ user_id: a.id, recipe_id: own.recipe }), "favorite recipe");
    await must(admin().from("log_entries").delete().eq("id", own.entry), "delete entry");
    await must(admin().from("recipes").delete().eq("id", own.recipe), "delete recipe");
    expect(await must(admin().from("log_items").select("id").eq("id", item), "items")).toEqual([]);
    expect(await must(admin().from("duplicate_group_members").select("entry_id").eq("group_id", own.group), "members")).toEqual([]);
    expect(await col("media_objects", "path", path, "entry_id")).toBeNull();
    expect(await must(admin().from("favorites_recipes").select("recipe_id").eq("recipe_id", own.recipe), "favorites")).toEqual([]);
  });
});

describe.skipIf(!HAS_BRANCH)("a health sample's event comes from the sample's source", () => {
  let a = {} as TestUser;
  beforeAll(async () => { a = await ensureUser("a"); await resetUser(a.id); });
  afterAll(async () => { await resetUser(a.id); });
  const sample = (source: string, event: string) => ({ user_id: a.id, type: "step_count", value: 1, unit: "count",
    source_id: source, ingest_event_id: event, tz: "UTC", start_time: "2026-11-03T00:00:00Z", end_time: "2026-11-03T00:00:00Z" });
  const apply = (source: string, event: string, date: string) => admin().rpc("health_ingest_apply", {
    p_user_id: a.id, p_source_id: source, p_event_id: event, p_samples: [{ type: "step_count", value: 5, unit: "count",
      start_time: `${date}T00:00:00Z`, end_time: `${date}T01:00:00Z`, tz: "UTC", vendor_sample_id: hex() }], });

  it("refuses cross-source event on sample insert or moving event to another source", async () => {
    const [s1, s2] = await Promise.all([seedSource(a.id), seedSource(a.id)]);
    expect((await admin().from("health_samples").insert(sample(s1.source, s2.event))).error?.code).toBe("42501");
    await must(admin().from("health_samples").insert(sample(s1.source, s1.event)), "sample");
    expect((await admin().from("ingest_events").update({ source_id: s2.source }).eq("id", s1.event)).error?.code).toBe("42501");
    expect(await col("ingest_events", "id", s1.event, "source_id")).toBe(s1.source);
  });
  it("health_ingest_apply accepts matching source/event and refuses another account's event", async () => {
    const [s, b] = await Promise.all([seedSource(a.id), ensureUser("b")]);
    await must(admin().from("health_samples").insert(sample(s.source, s.event)), "sample");
    expect((await apply(s.source, s.event, "2026-11-04")).error).toBeNull();
    expect((await apply(s.source, (await seedSource(b.id)).event, "2026-11-05")).error?.code).toBe("42501");
    await resetUser(b.id);
  });
});
