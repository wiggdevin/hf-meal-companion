// U6 (D3, F2): profile omit/null/idempotency contract at the real sync RPC boundary.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { settingsProfileFromRow, settingsProfileToRow, type UserSettingsProfileRow } from "@/lib/sync/user-settings";
const [URL, SERVICE_KEY] = [process.env.SUPABASE_TEST_URL ?? "", process.env.SUPABASE_TEST_SERVICE_ROLE_KEY ?? ""];
const branchDescribe = URL ? describe : describe.skip;
type SyncResult = Record<string, unknown> & { status: string; rev?: number; seq?: number };
type Payload = Record<string, unknown>;
let admin: SupabaseClient; const users: string[] = [];
async function createUser() {
  const { data, error } = await admin.auth.admin.createUser({
    email: `u6-profile-${crypto.randomUUID()}@meal-companion.test`, email_confirm: true });
  if (error || !data.user) throw error ?? new Error("could not create the U6 profile test user");
  return (users.push(data.user.id), data.user.id);
}
const op = (kind: "create" | "update", base_rev: number | null, payload: Payload, op_id = crypto.randomUUID()) =>
  ({ op_id, entity: "user_settings", entity_id: "settings", kind, base_rev, payload, client_ts: new Date().toISOString() });
const apply = async (userId: string, body: ReturnType<typeof op>) => {
  const { data, error } = await admin.rpc("apply_sync_op", { p_user_id: userId, p_op: body });
  if (error) throw error; return data as SyncResult;
};
const send = (u: string, kind: "create" | "update", rev: number | null, payload: Payload) => apply(u, op(kind, rev, payload));
const syncChanges = async (userId: string) => {
  const { data, error } = await admin.rpc("sync_changes", { p_user_id: userId, p_since: 0, p_limit: 500 });
  if (error) throw error; return data as Array<{ entity: string; current: (UserSettingsProfileRow & { rev: number }) | null }>;
};
const pulled = async (userId: string) => {
  const row = (await syncChanges(userId)).filter((c) => c.entity === "user_settings").at(-1)?.current;
  if (!row) throw new Error("profile sync pull returned no user_settings row"); return row;
};
const refused = async (userId: string, payload: Payload, msg: string) => {
  const res = await admin.rpc("apply_sync_op", { p_user_id: userId, p_op: op("update", 1, payload) });
  expect([res.data, res.error?.message?.includes(msg)]).toEqual([null, true]);
};
const [iso, title] = [(v: string | null | undefined) => new Date(v ?? "").toISOString(),
  URL ? "profile sync contract against a Supabase branch"
    : "profile sync contract (skipped: set SUPABASE_TEST_URL to run against a branch)"];
branchDescribe(title, () => {
  beforeAll(() => {
    if (!SERVICE_KEY) throw new Error("profile sync integration needs SUPABASE_TEST_SERVICE_ROLE_KEY");
    admin = createClient(URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  });
  afterAll(async () => { await Promise.all(users.map(async (id) => {
    const { error } = await admin.auth.admin.deleteUser(id); if (error) throw error; })); });
  it("creates profile fields, preserves omitted values, clears explicit nulls, and pulls camelCase", async () => {
    const [u, onboardedAt] = [await createUser(), "2026-09-19T18:30:00.000Z"];
    const base = { height_unit: "cm", weight_unit: "kg", weight_kg: 67.5, diet_prefs: { flags: ["gluten_free"], text: "No dairy" } };
    const upd = { activity_level: "moderate", goal: "maintain", training_weekdays: [1, 3, 5, 6] };
    const nulls = { height_unit: null, weight_unit: null, weight_kg: null, diet_prefs: null };
    for (const [kind, baseRev, payload, expected, rev] of [
      ["create", null, { ...base, activity_level: "active", goal: "recomp", training_weekdays: [1, 3, 5], onboarded_at: onboardedAt },
        { ...base, activity_level: "active", goal: "recomp", training_weekdays: [1, 3, 5] }, 1],
      ["update", 1, { ...upd, onboarded_at: onboardedAt }, { ...base, ...upd }, 2], ["update", 2, nulls, nulls, 3],
    ] as Array<["create" | "update", number | null, Payload, Payload, number]>) {
      expect(await send(u, kind, baseRev, payload)).toMatchObject({ status: "applied", rev });
      const row = await pulled(u); expect(row).toMatchObject({ ...expected, rev }); expect(iso(row.onboarded_at)).toBe(onboardedAt);
    }
    const profile = settingsProfileFromRow(await pulled(u));
    expect(profile).toMatchObject({ weightKg: null, heightUnit: "ft_in", weightUnit: "lb",
      activityLevel: "moderate", goal: "maintain", trainingWeekdays: [1, 3, 5, 6], dietPrefs: null });
    expect(iso(profile.onboardedAt)).toBe(onboardedAt);
  });
  it("handles duplicate retries, stale-revision conflicts, and invalid arrays/objects/units", async () => {
    const [u1, u2] = [await createUser(), await createUser()];
    const [body, seed] = [op("update", 1, { goal: "maintain" }),
      { weight_kg: 65, activity_level: "active", goal: "recomp", onboarded_at: "2026-09-19T18:30:00.000Z" }];
    await send(u1, "create", null, { ...seed, training_weekdays: [1, 3, 4, 5], diet_prefs: { flags: ["gluten_free"] } });
    expect(await apply(u1, body)).toMatchObject({ status: "applied", rev: 2 });
    expect(await apply(u1, body)).toMatchObject({ status: "duplicate" });
    expect(await send(u1, "update", 1, { goal: "lose_fat" }))
      .toMatchObject({ status: "conflict", current_rev: 2, current: { goal: "maintain", rev: 2 } });
    expect(await pulled(u1)).toMatchObject({ goal: "maintain", rev: 2 });
    expect((await syncChanges(u1)).filter((r) => r.entity === "user_settings")).toHaveLength(2);
    await send(u2, "create", null, { ...seed, training_weekdays: [1, 3, 5], diet_prefs: { flags: [] } });
    for (const [payload, msg] of [[{ training_weekdays: [1, 1, 3] }, "user_settings_training_weekdays_valid_check"],
      [{ diet_prefs: ["gluten_free"] }, "user_settings_diet_prefs_object_check"],
      [{ height_unit: "feet" }, "user_settings_height_unit_check"]] as Array<[Payload, string]>) await refused(u2, payload, msg);
    expect(await pulled(u2)).toMatchObject({ training_weekdays: [1, 3, 5], diet_prefs: { flags: [] }, rev: 1 });
  });
  it("W5: creates, updates, omits, clears and round-trips cuisines, country_code and diet_prefs.taste", async () => {
    const [u, taste] = [await createUser(), { dislikes: ["f:okra", "t:slimy"] }];
    const v2 = { cuisines: ["korean", "italian"], country_code: "US", diet_prefs: { flags: ["vegetarian"], water: { unit: "ml" }, taste } };
    const v4 = { cuisines: ["african", "korean", "caribbean"], country_code: "CA",
      diet_prefs: { flags: ["vegetarian"], taste: { dislikes: ["t:bitter"] } } };
    expect(await send(u, "create", null, { goal: "maintain" })).toMatchObject({ status: "applied", rev: 1 });
    expect(await pulled(u)).toMatchObject({ cuisines: [], country_code: null, rev: 1 });
    for (const [rev, payload, expected] of [[1, v2, v2], [2, { goal: "recomp" }, { ...v2, goal: "recomp", diet_prefs: { taste } }],
      [3, v4, { ...v4, diet_prefs: { taste: { dislikes: ["t:bitter"] } } }]] as Array<[number, Payload, Payload]>) {
      expect(await send(u, "update", rev, payload)).toMatchObject({ status: "applied", rev: rev + 1 });
      expect(await pulled(u)).toMatchObject({ ...expected, rev: rev + 1 });
    }
    const [before, rt] = [await pulled(u), settingsProfileToRow(settingsProfileFromRow(await pulled(u)))];
    await send(u, "update", 4, { cuisines: rt.cuisines, country_code: rt.country_code, diet_prefs: rt.diet_prefs });
    const after = await pulled(u);
    expect([after.cuisines, after.country_code, after.diet_prefs]).toEqual([before.cuisines, before.country_code, before.diet_prefs]);
    await send(u, "update", 5, { cuisines: [], country_code: null, diet_prefs: null }); const cleared = await pulled(u);
    expect([cleared, settingsProfileFromRow(cleared)]).toMatchObject([
      { cuisines: [], country_code: null, diet_prefs: null, rev: 6 }, { cuisines: [], countryCode: null, dietPrefs: null }]);
  });
  it("W5: preserves stored taste for pre-W5 diet_prefs, replaces on explicit taste, and clears on null", async () => {
    const [u, taste, replaced] = [await createUser(), { dislikes: ["f:okra", "t:slimy"] }, { dislikes: ["t:bitter"] }];
    const preW5 = { flags: ["vegan"], text: "No eggs", lifestyle: { cookingEffort: "minimal" }, water: { unit: "ml" } };
    await send(u, "create", null, { diet_prefs: { flags: ["vegetarian"], taste } });
    for (const [rev, diet_prefs, expected] of [
      [1, preW5, { ...preW5, taste }], [2, { ...preW5, taste: replaced }, { ...preW5, taste: replaced }],
      [3, { ...preW5, taste: {} }, { ...preW5, taste: {} }], [4, null, null], [5, preW5, preW5],
    ] as Array<[number, Payload | null, Payload | null]>) {
      expect(await send(u, "update", rev, { diet_prefs })).toMatchObject({ status: "applied", rev: rev + 1 });
      expect((await pulled(u)).diet_prefs).toEqual(expected);
    }
  });
  it("W5: refuses invalid cuisines, country codes and taste, through the RPC and directly", async () => {
    const u = await createUser();
    expect(await send(u, "create", null, { cuisines: ["japanese"], country_code: "US",
      diet_prefs: { flags: [], taste: { dislikes: ["f:okra"] } } })).toMatchObject({ status: "applied", rev: 1 });
    const [seven, fifty] = [["american", "latin_american", "italian", "mediterranean", "south_asian", "chinese", "japanese"],
      Array.from({ length: 50 }, (_, i) => `f:food ${i}`)];
    const taste = (value: unknown) => ({ diet_prefs: { flags: [], taste: value } });
    const [C, K, T] = ["user_settings_cuisines_valid", "user_settings_country_code_check", "user_settings_diet_prefs_taste_check"];
    for (const [payload, msg] of [[{ cuisines: seven }, C], [{ cuisines: ["korean", "korean"] }, C], [{ cuisines: ["klingon"] }, C],
      [{ cuisines: ["Korean"] }, C], [{ cuisines: [null] }, C], [{ cuisines: null }, "cuisines_null"],
      [{ cuisines: "korean" }, "cannot extract elements from a scalar"], [{ country_code: "us" }, K], [{ country_code: "USA" }, K],
      [taste(null), T], [taste({ dislikes: ["okra"] }), T], [taste({ dislikes: [7] }), T], [taste({ dislikes: "f:okra" }), T],
      [taste({ dislikes: [], likes: ["f:kale"] }), T],
      [taste({ dislikes: [...fifty, "f:food 50"] }), T]] as Array<[Payload, string]>) await refused(u, payload, msg);
    expect((await admin.from("user_settings").update({ cuisines: seven }).eq("user_id", u)).error?.message).toContain(C);
    expect((await admin.from("user_settings").update({ cuisines: null }).eq("user_id", u)).error?.message)
      .toMatch(/null value in column "cuisines"|user_settings_cuisines_valid/);
    const nonCanon = { dislikes: ["f:Okra"] };
    const [ok1, ok2, ok3] = [await send(u, "update", 1, { diet_prefs: { flags: [], taste: nonCanon } }),
      settingsProfileFromRow(await pulled(u)), await send(u, "update", 2, {
        cuisines: seven.slice(0, 6), diet_prefs: { flags: [], taste: { dislikes: fifty } } })];
    expect([ok1, ok2.dietPrefs?.taste, settingsProfileToRow(ok2).diet_prefs?.taste, ok3]).toMatchObject([
      { status: "applied", rev: 2 }, nonCanon, nonCanon, { status: "applied", rev: 3 }]);
    expect(await pulled(u)).toMatchObject({
      cuisines: seven.slice(0, 6), country_code: "US", diet_prefs: { taste: { dislikes: fifty } }, rev: 3 });
  });
});
