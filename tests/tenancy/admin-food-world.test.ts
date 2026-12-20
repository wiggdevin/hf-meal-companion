/** Spec 3.5 canary for /api/foods/world and lib/server/food-world.ts (Phase 18 W2b). */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FoodWorldRequest } from "@/lib/server/food-world";
import { LOCAL_READY, authReq, localPair, mustInsert, type LocalAccount } from "./_admin-canary-helpers";

const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));

import { GET, POST } from "@/app/api/foods/world/route";
import { GET as GETInvitation } from "@/app/api/foods/world/invitation/route";

const WORLD = "/api/foods/world";
const INVITE = "/api/foods/world/invitation";
const postWorld = (acct: LocalAccount, body: FoodWorldRequest, claimedId?: string) =>
  POST(authReq(acct, WORLD, { method: "POST", body, claimedId }));
const getJson = async (acct: LocalAccount, path: string, claimedId?: string) =>
  (await GET(authReq(acct, path, { claimedId }))).json();
const expectInv = async (acct: LocalAccount, eligible: boolean) =>
  expect(await (await GETInvitation(authReq(acct, INVITE))).json()).toEqual({ eligible });

describe.skipIf(!LOCAL_READY)("food world isolation (canary)", () => {
  const c = localPair("food-world", routeAdmin, async ({ admin, a, b }) => {
    for (const acct of [a, b]) {
      await mustInsert("user_settings", { user_id: acct.id, first_opened_at: new Date().toISOString() }, admin);
    }
    const rows = await admin.from("constraint_profiles").insert([
      { user_id: a.id, conditions: ["Celiac"], avoid_allergens: [], banned_categories: [] },
      { user_id: b.id, conditions: ["Celiac", "Gout canary"], avoid_allergens: [], banned_categories: [] },
    ]);
    if (rows.error) throw rows.error;
  });
  const setWorld = (id: string, food_world: "open" | "closed") =>
    c.admin.from("user_settings").update({ food_world }).eq("user_id", id);
  const state = async (id: string) => {
    const [settings, profile, confirmed] = await Promise.all([
      c.admin.from("user_settings").select("food_world").eq("user_id", id).single(),
      c.admin.from("constraint_profiles").select("conditions,avoid_allergens,condition_review_required").eq("user_id", id).single(),
      c.admin.from("food_world_condition_confirmations").select("condition_key,choice").eq("user_id", id),
    ]);
    return { world: settings.data?.food_world, profile: profile.data, confirmed: confirmed.data };
  };
  beforeEach(() => {
    vi.stubEnv("OPEN_WORLD_ENABLED", "1");
    vi.stubEnv("OPEN_WORLD_USER_IDS", "*");
    vi.stubEnv("CONDITION_PACKS_ENABLED", "1");
    vi.stubEnv("OPEN_WORLD_HOLD_USER_IDS", "");
  });
  afterAll(() => { vi.unstubAllEnvs(); });

  it("A's confirmations and switch reach only A's rows, even with B's id claimed", async () => {
    const before = await state(c.b.id);
    expect((await postWorld(c.a, { world: "open" }, c.b.id)).status).toBeGreaterThanOrEqual(400);
    expect((await postWorld(c.a, { world: "open", confirmations: [{ condition: "Celiac", choice: "pack" }] })).status).toBe(200);
    expect(await state(c.a.id)).toMatchObject({
      world: "open", profile: { avoid_allergens: ["gluten"], condition_review_required: false },
      confirmed: [{ condition_key: "celiac", choice: "pack" }],
    });
    expect(await state(c.b.id)).toEqual(before);
    expect(before).toMatchObject({ world: "closed", confirmed: [] });
  });

  it("refuses A's direct writes to the switch, the marker and the confirmations", async () => {
    expect((await c.a.client.from("user_settings").update({ food_world: "closed" }).eq("user_id", c.a.id)).error).not.toBeNull();
    expect((await c.a.client.from("constraint_profiles").update({ condition_review_required: true }).eq("user_id", c.a.id))
      .error).not.toBeNull();
    expect((await c.a.client.from("food_world_condition_confirmations")
      .insert({ user_id: c.b.id, condition_key: "gout canary", choice: "no_limit" })).error).not.toBeNull();
    expect((await c.a.client.from("food_world_condition_confirmations").select("user_id").eq("user_id", c.b.id)).data ?? []).toEqual([]);
    expect((await state(c.b.id)).confirmed).toEqual([]);
  });

  it("GET /api/foods/world answers each account's own row, and refuses the other's id claimed", async () => {
    await setWorld(c.a.id, "open");
    try {
      const aClaimsB = await GET(authReq(c.a, WORLD, { claimedId: c.b.id }));
      expect(aClaimsB.status).toBe(409);
      const refused = await aClaimsB.json();
      expect(refused).toMatchObject({ error: "account_mismatch" });
      expect(refused).not.toHaveProperty("world");
      const bClaimsA = await GET(authReq(c.b, WORLD, { claimedId: c.a.id }));
      expect(bClaimsA.status).toBe(409);
      expect(await bClaimsA.json()).not.toHaveProperty("world");
      expect(await getJson(c.a, WORLD)).toEqual({ world: "open", openDefaultPending: false, starterSeed: false });
      expect(await getJson(c.b, WORLD)).toEqual({ world: "closed", openDefaultPending: false, starterSeed: false });
    } finally { await setWorld(c.a.id, "closed"); }
  });

  it("invitation: eligible only while closed, released and not held — a held account never sees it (acceptance 4)", async () => {
    await setWorld(c.a.id, "closed");
    await expectInv(c.a, true);
    vi.stubEnv("OPEN_WORLD_HOLD_USER_IDS", c.a.id);
    await expectInv(c.a, false);
    await expectInv(c.b, true);
    vi.stubEnv("OPEN_WORLD_HOLD_USER_IDS", "");
    await setWorld(c.a.id, "open");
    await expectInv(c.a, false);
    await setWorld(c.a.id, "closed");
    vi.stubEnv("OPEN_WORLD_ENABLED", "");
    await expectInv(c.a, false);
  });
});
