/** Spec 3.5 admin-client helpers: each runs for A while B holds canary rows with B-side controls. */
import "./local-only";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HAS_BRANCH, HAS_DB, adminClient, ensureUser, userClient, type TestUser } from "../helpers/supabase";
import { loadSuggestionEvidence } from "@/lib/coach/suggest-policy";
import { reserveSpend, settleSpend } from "@/lib/ai/spend";
import { recordCoachIntentEvent } from "@/lib/server/coach-intent-telemetry";
import { dayTotalsPrivileged } from "@/lib/server/day-totals";
import { withTokenUser } from "@/lib/server/privileged";
import { defaultPorts } from "@/lib/server/coach-ports";
import { composePoolPorts } from "@/lib/server/compose-pool-ports";
import { roleAdvicePorts } from "@/lib/server/coach-role-advice";
import { runDirectBlockTool } from "@/lib/coach/blocks";
import { ensureUserFoodFacets } from "@/lib/foods/facet-warm";
import { sameNameRefIds } from "@/lib/server/catalog-names";
import { foodKey, inputHash } from "@/lib/foods/facet-keys";
import { OCCASION_RUBRIC_VERSION, RUBRIC_VERSION } from "@/lib/foods/facets";
import { occasionFacetEvidence } from "@/lib/server/occasion-facets";
import { dropCatalogFoods, seedCatalogFood } from "../log/fixtures";
import { mintToken, toBytea } from "@/lib/server/tokens";
import { purge } from "./seed";
import { assertLocalTargets } from "./target-guard";
import { mustInsert, snapB } from "./_admin-canary-helpers";

const db = () => adminClient();
const [CANARY_KCAL, CANARY_KG, CANARY_P, CANARY_WEEK_KCAL, CANARY_FACET_P] = [4242.4242, 77.7, 0.123, 3131, 0.777];
const CANARY_FACET = `canary-${crypto.randomUUID()}`;
const DATE = "2020-04-04";
const insert = async (table: string, row: Record<string, unknown>) =>
  String((await mustInsert<{ id?: string }>(table, row)).id ?? "");
async function userFoodRef(owner: string, name: string, allergen_tags = ["canary-tag"]) {
  const foodId = await insert("user_foods", { user_id: owner, name, kind: "custom", allergen_tags });
  return insert("food_refs", { kind: "user", user_food_id: foodId });
}
const foodIdOfRef = async (ref: string) =>
  String((await db().from("food_refs").select("user_food_id").eq("id", ref).single()).data?.user_food_id);
async function seedLogDay(userId: string, day: string, foodRefId: string, snapshot: Record<string, unknown>) {
  const entry = await insert("log_entries", {
    id: crypto.randomUUID(), user_id: userId, eaten_at: `${day}T12:00:00Z`,
    tz: "UTC", local_date: day, slot: "meal-1", method: "text",
  });
  await insert("log_items", {
    id: crypto.randomUUID(), entry_id: entry, seq: 1, qty: 1, unit: "g", grams: 100, food_ref_id: foodRefId, snapshot,
  });
}
const chartTool = (userId: string, args: Record<string, unknown>, date: string, weightUnit?: "kg" | "lb") =>
  runDirectBlockTool("show_chart", args, {
    admin: db(), userId, date, tz: "UTC", context: null, profile: {} as never,
    newId: () => crypto.randomUUID(), ...(weightUnit ? { weightUnit } : {}),
  });

describe.skipIf(!HAS_BRANCH || !HAS_DB)("admin-client helpers answer only for their account", () => {
  let a: TestUser;
  let b: TestUser;
  let bRef = "";
  const keepB = (fn: () => Promise<void>) => snapB(b.id, fn);
  async function upsertBFacet(facet: string, rubric_version: number | string, p: number) {
    const food = await db().from("food_refs").select("user_foods(id,rev,name,brand,ingredients_text)").eq("id", bRef).single();
    expect(food.error).toBeNull();
    const uf = (food.data as unknown as {
      user_foods: { id: string; rev: number; name: string; brand: string | null; ingredients_text: string | null };
    }).user_foods;
    const res = await db().from("food_facets").upsert({
      food_key: foodKey({ kind: "user_food", id: uf.id, rev: uf.rev }),
      input_hash: inputHash({ name: uf.name, brand: uf.brand, ingredientsText: uf.ingredients_text }),
      facet, rubric_version, p, model: "tenancy", user_id: b.id,
    });
    expect(res.error).toBeNull();
    return uf;
  }

  beforeAll(async () => {
    assertLocalTargets();
    [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
    await purge([a.id, b.id]);
    bRef = await userFoodRef(b.id, "canary food of B");
    await insert("user_food_prefs", { user_id: b.id, food_ref_id: bRef, status: "avoid", role: "protein" });
    await seedLogDay(b.id, DATE, bRef, { energy_kcal: { amount: CANARY_KCAL, unit: "kcal" } });
    await insert("ai_calls", {
      user_id: b.id, purpose: "tenancy", provider: "test", model_id: "m", sdk_version: "1", cost_estimate: 999,
    });
  });
  beforeEach(() => {
    vi.stubEnv("AI_DAILY_SPEND_CAP_USD", "5");
    vi.stubEnv("AI_GLOBAL_DAILY_SPEND_CAP_USD", "1000000");
  });
  afterAll(async () => { vi.unstubAllEnvs(); await purge([a.id, b.id]); });

  it("suggestion evidence: B's food, mark and facets never become A's evidence", async () => {
    await upsertBFacet("human_food", RUBRIC_VERSION, CANARY_P);
    const item = { foodRefId: bRef, catalogFoodRevisionId: null } as never;
    const forB = JSON.stringify(await loadSuggestionEvidence(b.id, [item], { needsNoCook: false }));
    expect(forB).toContain("canary-tag");
    expect(forB).toContain(String(CANARY_P));
    await keepB(async () => {
      const forA = await loadSuggestionEvidence(a.id, [item], { needsNoCook: false });
      expect(JSON.stringify(forA)).not.toContain("canary-tag");
      expect(JSON.stringify(forA)).not.toContain(String(CANARY_P));
      expect(forA.status === "ready" ? Object.keys(forA.byIdentity) : []).toEqual([]);
    });
  });

  it("occasion facets: A never gets facet evidence for B's food, B does", async () => {
    const uf = await upsertBFacet("breakfast_fit", OCCASION_RUBRIC_VERSION, 0.913);
    const gate = {
      open: true as const, rubricVersion: OCCASION_RUBRIC_VERSION, calibrationId: "canary",
      thresholds: { breakfast: 0.5, lunch: 0.5, dinner: 0.5, snack: 0.5 },
    };
    const asked = [{ id: "x", kind: "user_food" as const, userFoodId: uf.id }];
    expect((await occasionFacetEvidence(db(), b.id, asked, { gate })).scores.x?.breakfast).toBeGreaterThan(0.5);
    await keepB(async () => expect((await occasionFacetEvidence(db(), a.id, asked, { gate })).scores).toEqual({}));
  });

  it("day totals: A's privileged totals exclude B's canary intake", async () => {
    expect(JSON.stringify(await dayTotalsPrivileged(db(), b.id, DATE))).toContain(String(CANARY_KCAL));
    expect(JSON.stringify(await dayTotalsPrivileged(db(), a.id, DATE))).not.toContain(String(CANARY_KCAL));
  });

  it("spend cap: B's spend never counts against A's own cap", async () => {
    await expect(reserveSpend(db(), b.id, 0.01)).rejects.toMatchObject({ status: 429 });
    await settleSpend(db(), await reserveSpend(db(), a.id, 0.01), 0);
  });

  it("intent telemetry: A's event is filed under A and leaves B's rows", () => keepB(async () => {
    const latency = 700_000 + Math.floor(Math.random() * 1000);
    await recordCoachIntentEvent(db(), a.id, {
      intent: "question", winningConfidence: 0.9, minArgumentConfidence: null,
      fastPathTaken: false, fallbackReason: "none", latencyMs: latency,
    });
    const rows = await db().from("coach_intent_events").select("user_id").eq("latency_ms", latency);
    expect(rows.error).toBeNull();
    expect(rows.data).toEqual([{ user_id: a.id }]);
  }));

  it("coach ports: A's food search and day totals never return B's canaries", async () => {
    await seedCatalogFood(db(), a.id, {
      sourceId: `tenancy-ports-${crypto.randomUUID()}`, description: "Tenancy ports food", per100g: { protein: 1 },
    });
    const mk = async (u: TestUser) => defaultPorts(await userClient(u), db(), () => crypto.randomUUID(), { tz: "UTC", date: DATE });
    const [forA, forB] = await Promise.all([mk(a), mk(b)]);
    const read = async (p: typeof forA, id: string) =>
      JSON.stringify([await p.searchFoods(id, "canary food of B", 5), await p.dayTotals(id, DATE)]);
    const bSees = await read(forB, b.id);
    expect(bSees).toContain(bRef);
    expect(bSees).toContain(String(CANARY_KCAL));
    await keepB(async () => {
      const aSees = await read(forA, a.id);
      expect(aSees).not.toContain(bRef);
      expect(aSees).not.toContain(String(CANARY_KCAL));
    });
    await dropCatalogFoods(db(), "tenancy-ports-");
  });

  it("compose pool ports: A's compose_meal pool and ref map never see B's canary Eats food", async () => {
    const ref = await userFoodRef(b.id, "Chicken breast", []);
    const foodId = await foodIdOfRef(ref);
    await insert("user_food_prefs", { user_id: b.id, food_ref_id: ref, status: "eats", role: "protein" });
    await keepB(async () => {
      const [pA, pB] = await Promise.all([a, b].map(async (u) => composePoolPorts(await userClient(u), db())));
      const [forA, forB] = await Promise.all([pA.pool!(a.id), pB.pool!(b.id)]);
      expect(forB[foodId]?.name).toBe("Chicken breast");
      expect(forA[foodId]).toBeUndefined();
      const [rA, rB] = await Promise.all([pA.poolRefs!(a.id), pB.poolRefs!(b.id)]);
      expect(rB[foodId]).toBe(ref);
      expect(rA[foodId]).toBeUndefined();
    });
  });

  it("role advice: A's stored-role lookup never returns B's role for B's food", async () => {
    expect((await roleAdvicePorts(db(), b.id).storedRoles([bRef])).get(bRef)).toBe("protein");
    expect((await roleAdvicePorts(db(), a.id).storedRoles([bRef])).get(bRef) ?? null).toBeNull();
  });

  it("coach chart blocks: A's weight chart never plots B's canary weigh-ins", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const src = await insert("health_sources", { user_id: b.id, kind: "health_auto_export", device_label: "tenancy" });
    for (const daysAgo of [1, 2, 3]) {
      const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
      await insert("health_samples", {
        user_id: b.id, source_id: src, type: "body_mass", value: CANARY_KG, unit: "kg",
        start_time: at, end_time: at, tz: "UTC", vendor_sample_id: `tenancy-chart-${daysAgo}`,
      });
    }
    expect(JSON.stringify(await chartTool(b.id, { chart: "weight_trend", days: 30 }, today, "kg"))).toContain(String(CANARY_KG));
    expect(JSON.stringify(await chartTool(a.id, { chart: "weight_trend", days: 30 }, today, "kg"))).not.toContain(String(CANARY_KG));
  });

  it("coach chart blocks: A's kcal week never takes its days from B's log", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const macros = { kcal: 2000, protein: 100, carbs: 265, fat: 60 };
    for (const u of [a, b]) {
      await insert("target_profiles", {
        user_id: u.id, effective_from: "2020-01-01", kcal_train: 2000, kcal_rest: 2000, authored_by: "user",
        mode: "grams", protein_g: 100, fat_g: 60, carb_g: 265, protein_g_min: 100, target_source: "manual",
        training_macros: macros, rest_macros: macros, input_weight_kg: 70, input_weight_source: "onboarding",
        input_training_weekdays: [1], input_activity_level: "moderate", input_goal: "maintain", formula_name: "tenancy",
      });
    }
    const snap = { energy_kcal: { amount: CANARY_WEEK_KCAL, unit: "kcal" }, energy_kcal_calc: { amount: CANARY_WEEK_KCAL, unit: "kcal" } };
    for (const d of [0, 1, 2]) await seedLogDay(b.id, new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10), bRef, snap);
    for (const args of [{ chart: "kcal_week" }, { chart: "kcal_week", days: 7 }]) {
      const forB = (await chartTool(b.id, args, today)) as { data: { points?: number }; block: unknown };
      if (!args.days) expect(forB.data.points).toBeGreaterThan(0);
      expect(JSON.stringify(forB.block)).toContain(String(CANARY_WEEK_KCAL));
      const forA = (await chartTool(a.id, args, today)) as { data: { points?: number }; block: unknown };
      expect(forA.data.points ?? 0).toBe(0);
      expect(JSON.stringify(forA)).not.toContain(String(CANARY_WEEK_KCAL));
    }
  });

  it("coach photo block: a meal photo of B is never shown to A", async () => {
    const day = "2020-04-05", show = (userId: string) => runDirectBlockTool("show_photos", { from: day, to: day }, {
      admin: db(), userId, date: day, tz: "UTC", context: null, profile: {} as never, newId: () => crypto.randomUUID(),
    });
    await seedLogDay(b.id, day, bRef, {});
    expect((await show(b.id)).block, "a meal with no photo").toBeNull();
    const entry = await db().from("log_entries").select("id").eq("user_id", b.id).eq("local_date", day).single();
    await insert("media_objects", {
      path: `media/${b.id}/${crypto.randomUUID()}.jpg`, user_id: b.id, kind: "image", bytes: 3, entry_id: entry.data?.id,
    });
    expect((await show(b.id)).block).toMatchObject({ photos: [{ entryId: entry.data?.id, date: day, at: "12:00", title: "canary food of B" }] });
    expect(await show(a.id)).toMatchObject({ block: null, data: { available: false } });
  });

  it("facet warming: judgments are written under the food's owner; A cannot warm B's food", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "tenancy-key");
    vi.stubEnv("AI_DAILY_SPEND_CAP_USD", "100000");
    const calls: string[] = [];
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", (async (input: string | URL | Request, init?: RequestInit) => {
      if (!String(input instanceof Request ? input.url : input).startsWith("https://api.typesafe.ai/")) return real(input, init);
      calls.push(String(init?.body));
      const qs = Object.keys((JSON.parse(String(init?.body)) as { questions: Record<string, unknown> }).questions);
      return new Response(JSON.stringify({
        model: "jev", answers: Object.fromEntries(qs.map((k) => [k, { type: "noul", noul: CANARY_FACET_P }])),
        usage: { input_tokens: 1, output_tokens: 1 },
      }), { status: 200 });
    }) as typeof fetch);
    try {
      const facetRows = async (id: string) => {
        const { data, error } = await db().from("food_facets").select("user_id, p").like("food_key", `user_food:${id}:%`);
        if (error) throw new Error(error.message);
        return data ?? [];
      };
      const [bFood, aFood] = await Promise.all([
        foodIdOfRef(await userFoodRef(b.id, `${CANARY_FACET} of B`)), foodIdOfRef(await userFoodRef(a.id, "tenancy food of A")),
      ]);
      await keepB(async () => {
        const byA = await ensureUserFoodFacets([bFood], { userId: a.id });
        expect(byA.judged + byA.writes).toBe(0);
        expect(calls.join("\n")).not.toContain(CANARY_FACET);
        expect(await facetRows(bFood)).toEqual([]);
      });
      const byB = await ensureUserFoodFacets([bFood], { userId: b.id });
      expect(byB.writes).toBeGreaterThan(0);
      const bRows = await facetRows(bFood);
      expect(bRows.length).toBe(byB.writes);
      expect(bRows.every((r) => r.user_id === b.id)).toBe(true);
      const own = await ensureUserFoodFacets([aFood], { userId: a.id });
      expect(own.writes).toBeGreaterThan(0);
      expect((await facetRows(aFood)).every((r) => r.user_id === a.id)).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });

  it("same-name refs: A's avoid-family lookup returns shared catalog refs, never B's food", async () => {
    const name = `Tenancyzz ${crypto.randomUUID().slice(0, 8)}`;
    const bFood = await userFoodRef(b.id, name);
    const catalog = await seedCatalogFood(db(), a.id, {
      sourceId: `tenancy-names-${crypto.randomUUID()}`, description: `${name}, raw`, per100g: { protein: 1 },
    });
    await keepB(async () => {
      const refs = await sameNameRefIds(await userClient(a), db(), a.id, name);
      expect(refs).toContain(catalog.foodRefId);
      expect(refs).not.toContain(bFood);
      const kinds = await db().from("food_refs").select("kind").in("id", refs);
      expect(kinds.error).toBeNull();
      expect((kinds.data ?? []).every((r) => r.kind === "catalog")).toBe(true);
    });
    await dropCatalogFoods(db(), "tenancy-names-");
  });

  it("token boundary: each token resolves to its own user, never the other", async () => {
    const tokens: Record<string, string> = {};
    for (const u of [a, b]) {
      const { raw, hash } = mintToken();
      await insert("api_tokens", { user_id: u.id, label: "tenancy", token_hash: toBytea(hash), scopes: ["read"] });
      tokens[u.id] = raw;
    }
    const who = (raw: string) => withTokenUser(
      new Request("https://app.test/api/mcp", { headers: { authorization: `Bearer ${raw}` } }),
      "read", async (ctx) => ctx.userId,
    );
    expect(await who(tokens[a.id])).toBe(a.id);
    expect(await who(tokens[b.id])).toBe(b.id);
  });
});
