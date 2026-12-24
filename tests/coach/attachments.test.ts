import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { coachTurnRequestSchema } from "@/lib/coach/types";
import { HttpError } from "@/lib/server/auth";
import { TURN_SAVE_DEADLINE_MS } from "@/lib/coach/turn";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { makeFakeDb, savedAssistant, type Row } from "./_w4c1_db";
import { advancingClock, seqIds } from "./_w4c1_helpers";

const USER = "3f1b1a2c-0000-4000-8000-000000000001";
const FOOD_REF = "3f1b1a2c-0000-4000-8000-000000000002";
const MESSAGE = "3f1b1a2c-0000-4000-8000-000000000003";
const THREAD = "3f1b1a2c-0000-4000-8000-000000000004";
const MEDIA = `media/${USER}/3f1b1a2c-0000-4000-8000-000000000005.jpg`;
const OTHER_USER = "3f1b1a2c-0000-4000-8000-000000000099";

type Ingredient = { seq: number; name?: string; allergen_tags: string[]; raw_text?: string | null };
const catalog = (status?: "eats" | "avoid", cats: string[] = []) => ({
  catalog_food_revisions: [{
    id: 71, catalog_food_id: 7, description: "Plain rice", brand: null, category: "Grains", policy_categories: cats,
    quality_class: "analytical", quality_flags: [], catalog_versions: { version_label: "2026-09" },
    catalog_food_nutrients: [{ nutrient_code: "energy_kcal", amount_per_100g: 130 }, { nutrient_code: "protein", amount_per_100g: 2.7 }],
    catalog_portions: [{ id: 9, description: "1 cup", gram_weight: 158, is_default: true, seq: 1 }],
    catalog_ingredients: [{ seq: 1, allergen_tags: [], raw_text: "rice" }] as Ingredient[],
  }],
  catalog_barcodes: [{ gtin14: "00012345678905", catalog_food_id: 7, source: "fdc_branded" }],
  food_refs: [{ id: FOOD_REF, catalog_food_id: 7 }],
  constraint_profiles: [{ user_id: USER, avoid_allergens: ["gluten", "dairy", "apple"], avoid_food_ref_ids: [], banned_categories: ["simple_sugars"] }],
  ...(status ? { user_food_prefs: [{ user_id: USER, food_ref_id: FOOD_REF, status }] } : {}),
});
const bcReq = (over: Record<string, unknown> = {}) => ({
  threadId: null, messageId: MESSAGE, text: "", now: "2026-09-19T16:00:00.000Z", tz: "America/Denver",
  attachment: { kind: "barcode" as const, v: 1 as const, gtin14: "00012345678905", foodRefId: FOOD_REF,
    revisionId: "71", localDate: "2026-09-19", slot: "meal-2" as const, scannedAt: "2026-09-19T16:00:00.000Z" }, ...over,
});
const capReq = (att: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  threadId: null, messageId: MESSAGE, text: "", tz: "America/Denver",
  attachment: { kind: "capture" as const, v: 1 as const, method: "photo" as const, mediaPath: MEDIA, localDate: "2026-09-19", ...att },
  ...extra,
});
const draft = (method: "photo" | "label") => ({
  draftId: "3f1b1a2c-0000-4000-8000-000000000006", method, notes: [],
  items: [{ seq: 0, label: "Chicken and rice", foodRefId: FOOD_REF, catalogFoodRevisionId: 71, grams: 250, qty: 1,
    unit: "plate", portionId: null, confidence: 0.9, policy: { verdict: "allowed" as const }, alternatives: [], autoResolved: true }],
  spend: { usedToday: 1, softCap: 20 }, timings: { model: 25, ground: 10 },
});
const ids = () => seqIds([THREAD, "block-1", "assistant-1", "block-2", "assistant-2"]);
const noAi = () => ({
  generate: vi.fn(() => { throw new Error("Gemini must not run"); }) as never,
  classifyIntent: vi.fn(() => { throw new Error("Jev must not run"); }) as never,
});
const mkDb = (tables: Record<string, Row[]> = {}, readErrors?: Record<string, { message: string }>) =>
  makeFakeDb({ tables, readErrors });
const blockedAt = (r: Awaited<ReturnType<typeof runTurn>>, reason: string, extra: Record<string, unknown> = {}) =>
  expect(r.messages[1]).toMatchObject({
    blocks: [{ policy: { blocked: true, reason, ...extra }, draft: { match: { policy: { verdict: "blocked", reason } } } }],
  });
const expectHttp = (err: unknown, status: number, code: string) => {
  expect(err).toBeInstanceOf(HttpError);
  expect(err).toMatchObject({ status, code });
};

describe("coach attachment turns", () => {
  beforeEach(() => vi.stubEnv("COACH_ENABLED", "1"));
  afterEach(() => vi.unstubAllEnvs());

  it("persists a policy-clean barcode draft without calling Jev or Gemini", async () => {
    const db = mkDb(catalog());
    const [generate, classifyIntent] = [vi.fn(), vi.fn()];
    const res = await runTurn(db.client, db.client, USER, bcReq(), {
      generate: generate as never, classifyIntent: classifyIntent as never, now: advancingClock(), newId: ids(),
    });
    expect(generate).not.toHaveBeenCalled();
    expect(classifyIntent).not.toHaveBeenCalled();
    expect(res.model.modelId).toBe("");
    expect(res.timings).toEqual({ model: 0, ground: 0, attach: 10, "reply-done": 10 });
    expect(res.messages[0]).toMatchObject({ content: "Scanned a barcode", attachments: [{ kind: "barcode", revisionId: "71" }] });
    expect(res.messages[1]).toMatchObject({
      provenance: { ai: false, source: "app" },
      blocks: [{ kind: "log_draft", v: 1, source: "barcode", status: "pending", localDate: "2026-09-19",
        policy: { blocked: false }, provenance: { ai: false, source: "app" },
        draft: { status: "resolved", cached: false, match: {
          foodRefId: FOOD_REF, revisionId: 71, portions: [{ id: 9, gramWeight: 158, isDefault: true }],
        } } }],
    });
    expect(savedAssistant(db.writes)?.tool_calls).toMatchObject({ blocks: [{ status: "pending" }] });
    expect(res.provenance).toEqual({ ai: false, source: "app" });
  });

  it.each([
    ["ingredient raw_text allergen (finding #10)",
      [{ seq: 1, allergen_tags: [], raw_text: "Rice, apple juice concentrate" }], ["gluten", "dairy", "apple"], "allergen:apple"],
    ["split raw_text in seq 2 (finding #2)",
      [{ seq: 1, allergen_tags: [], raw_text: "Water, rice, salt." }, { seq: 2, allergen_tags: [], raw_text: "Peanut oil." }],
      ["peanut"], "allergen:peanut"],
    ["parsed allergen name in seq 2",
      [{ seq: 1, allergen_tags: [], raw_text: "Water, rice, salt." }, { seq: 2, name: "peanut", allergen_tags: [] }],
      ["peanut"], "allergen:peanut"],
  ] as const)("blocks barcode when %s", async (_l, ingredients, avoid, reason) => {
    const s = catalog();
    s.catalog_food_revisions[0].catalog_ingredients = ingredients.map((i) => ({ ...i, allergen_tags: [...i.allergen_tags] }));
    s.constraint_profiles[0].avoid_allergens = [...avoid];
    const db = mkDb(s);
    blockedAt(await runTurn(db.client, db.client, USER, bcReq(), { ...noAi(), now: () => 0, newId: ids() }), reason);
  });

  it("re-evaluates Avoid mark and banned categories", async () => {
    const d1 = mkDb(catalog("avoid"));
    blockedAt(await runTurn(d1.client, d1.client, USER, bcReq(), { ...noAi(), now: () => 0, newId: ids() }),
      "avoid_list", { blockedItemIds: [FOOD_REF] });
    const d2 = mkDb(catalog(undefined, ["simple_sugars"]));
    blockedAt(await runTurn(d2.client, d2.client, USER, bcReq(), { ...noAi(), now: () => 0, newId: ids() }), "category:simple_sugars");
  });

  it.each([
    ["user_food_prefs", 500, "policy_failed"], ["constraint_profiles", 500, "policy_failed"],
    ["catalog_barcodes", 500, "catalog_failed"], ["food_refs", 500, "catalog_failed"], ["coach_messages", 500, "internal"],
  ])("fails closed when %s read fails (%i %s)", async (table, status, code) => {
    const db = mkDb(catalog("avoid"), { [table]: { message: "read failed" } });
    expectHttp(await runTurn(db.client, db.client, USER, bcReq(), { now: () => 0, newId: ids() }).catch((c) => c), status, code);
    expect(db.writes.filter((w) => w.table === "coach_messages")).toEqual([]);
  });

  it("rejects mismatched GTIN/revision/food_ref and another user's media path", async () => {
    const tables = catalog();
    tables.food_refs[0].catalog_food_id = 999;
    const d1 = mkDb(tables);
    expectHttp(await runTurn(d1.client, d1.client, USER, bcReq(), { now: () => 0, newId: ids() }).catch((c) => c),
      400, "attachment_mismatch");
    expect(d1.writes.filter((w) => w.table === "coach_messages")).toEqual([]);

    const d2 = mkDb();
    const propose = vi.fn().mockResolvedValue(draft("photo"));
    const mediaPath = `media/${OTHER_USER}/3f1b1a2c-0000-4000-8000-000000000005.jpg`;
    expectHttp(await runTurn(d2.client, d2.client, USER, capReq({ mediaPath }), { attachment: { propose }, now: () => 0, newId: ids() })
      .catch((c) => c), 400, "attachment_mismatch");
    expect(propose).not.toHaveBeenCalled();
    expect(d2.writes).toEqual([]);
  });

  it("replays a saved messageId without another write or AI call (including late 503 save)", async () => {
    const db = mkDb(catalog());
    const [generate, classifyIntent] = [vi.fn(), vi.fn()];
    const deps = { generate: generate as never, classifyIntent: classifyIntent as never, now: () => 0, newId: ids() };
    const first = await runTurn(db.client, db.client, USER, bcReq(), deps);
    await new Promise((r) => setTimeout(r, 0));
    const writes = db.writes.length;
    const replay = await runTurn(db.client, db.client, USER, bcReq(), deps);
    expect([replay.threadId, replay.messages, replay.provenance]).toEqual([first.threadId, first.messages, first.provenance]);
    expect(replay.timings).toEqual({ model: 0, ground: 0, attach: 0, "reply-done": 0 });
    expect(db.writes).toHaveLength(writes);
    expect(generate).not.toHaveBeenCalled();
    expect(classifyIntent).not.toHaveBeenCalled();
  });

  it.each([
    ["user", 503, "in_progress"],
    ["assistant", 404, undefined],
  ] as const)("handles existing %s message row without reply replay", async (role, status, code) => {
    const db = mkDb({
      coach_threads: [{ id: THREAD, user_id: USER, kind: "chat", deleted_at: null }],
      coach_messages: [{ id: MESSAGE, thread_id: THREAD, user_id: USER, role,
        content: "row", seq: role === "user" ? 1 : 2, tool_calls: {}, created_at: new Date().toISOString() }],
    });
    const match = code ? { status, code } : { status };
    await expect(runTurn(db.client, db.client, USER, bcReq(), { now: () => 0, newId: ids() })).rejects.toMatchObject(match);
  });

  it("refuses a ninth new attachment before the capture model runs", async () => {
    const db = mkDb({ coach_threads: Array.from({ length: 8 }, (_, i) => ({
      id: `chat-${i}`, user_id: USER, kind: "chat", deleted_at: null,
    })) });
    const propose = vi.fn();
    await expect(runTurn(db.client, db.client, USER, capReq(), { attachment: { propose }, now: () => 0, newId: ids() }))
      .rejects.toMatchObject({ status: 409, code: "chat_limit" });
    expect(propose).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
  });

  it("saves nothing when the proposal lands after the turn's save deadline (Sol review)", async () => {
    const db = mkDb();
    const propose = vi.fn(async () => { await new Promise((r) => setTimeout(r, 120)); return draft("photo"); });
    const err = await runTurn(db.client, db.client, USER, capReq(), {
      attachment: { propose }, now: advancingClock(), newId: ids(), startedAt: Date.now() - TURN_SAVE_DEADLINE_MS + 40,
    }).catch((c) => c);
    expect(err).toMatchObject({ status: 503, code: "timeout" });
    await new Promise((r) => setTimeout(r, 150));
    expect(db.writes.filter((w) => w.table === "coach_messages")).toEqual([]);
  });

  it("runs only proposeDraft for a capture, preserves slot-less captures, and handles model failure", async () => {
    const db = mkDb();
    const propose = vi.fn().mockResolvedValue(draft("photo"));
    const [generate, classifyIntent] = [vi.fn(), vi.fn()];
    const r1 = await runTurn(db.client, db.client, USER, capReq({ slot: "meal-2" }), {
      generate: generate as never, classifyIntent: classifyIntent as never,
      attachment: { propose }, now: advancingClock(), newId: ids(),
    });
    expect(propose.mock.calls[0][3]).toMatchObject({ method: "photo", mediaPath: MEDIA, localDate: "2026-09-19", slot: "meal-2" });
    expect([generate.mock.calls.length, classifyIntent.mock.calls.length]).toEqual([0, 0]);
    expect(r1.timings).toEqual({ model: 0, ground: 0, attach: 10, "reply-done": 10 });
    expect(r1.messages[0]).toMatchObject({ content: "Sent a photo" });
    expect(r1.provenance).toEqual({ ai: true, source: "model" });
    expect(r1.messages[1]).toMatchObject({
      provenance: { ai: true, source: "model" },
      blocks: [{ source: "capture", method: "photo", provenance: { ai: true, source: "model" } }],
    });

    const d2 = mkDb();
    const r2 = await runTurn(d2.client, d2.client, USER, capReq(), { attachment: { propose }, now: () => 0, newId: ids() });
    expect(propose.mock.calls[1][3]).not.toHaveProperty("slot");
    expect(r2.messages[1].blocks?.[0]).not.toHaveProperty("slot");

    const d3 = mkDb();
    const r3 = await runTurn(d3.client, d3.client, USER, capReq(), {
      attachment: { propose: vi.fn().mockRejectedValue(new HttpError(503, "provider_unavailable", "down")) },
      now: () => 0, newId: ids(),
    });
    expect(r3.messages[1]).toMatchObject({ content: "I couldn't read that photo. Try again or search.",
      provenance: { ai: false, source: "app" } });
    expect("blocks" in r3.messages[1]).toBe(false);
    expect(savedAssistant(d3.writes)?.tool_calls).toEqual({ provenance: { ai: false, source: "app" } });
    expect(r3.provenance).toEqual({ ai: false, source: "app" });
  });

  it("keeps attachment turns in the canonical request schema", () => {
    const att = { kind: "capture" as const, v: 1 as const, method: "photo" as const, mediaPath: MEDIA, localDate: "2026-09-19" };
    expect(coachTurnRequestSchema.safeParse({ threadId: null, messageId: MESSAGE, text: "", attachment: att }).success).toBe(true);
    expect(coachTurnRequestSchema.safeParse({ threadId: null, messageId: MESSAGE, text: "" }).success).toBe(false);
    expect(coachTurnRequestSchema.safeParse({
      threadId: null, messageId: MESSAGE, text: "", attachment: { ...att, mediaPath: MEDIA.replace(/\.jpg$/, ".m4a") },
    }).success).toBe(false);
  });

  it("allows a label rerun against the same media path and preserves F-108 capture time/zone", async () => {
    const SERVER_NOW = Date.parse("2026-09-19T16:05:00.000Z");
    const db = mkDb();
    const propose = vi.fn().mockResolvedValueOnce(draft("photo")).mockResolvedValueOnce(draft("label"));
    const photo = { slot: "meal-2" as const, pickedAt: "2026-09-19T15:40:00.000Z", tz: "America/Denver" };
    const newId = ids();
    const r1 = await runTurn(db.client, db.client, USER, capReq(photo),
      { attachment: { propose }, now: () => SERVER_NOW, newId });
    const r2 = await runTurn(db.client, db.client, USER, capReq({ ...photo, method: "label" }, {
      threadId: r1.threadId, messageId: "3f1b1a2c-0000-4000-8000-000000000007", tz: "America/New_York",
    }), { attachment: { propose }, now: () => SERVER_NOW + 3_600_000, newId });
    expect(propose.mock.calls.map((c) => c[3])).toMatchObject([
      { method: "photo", mediaPath: MEDIA }, { method: "label", mediaPath: MEDIA },
    ]);
    expect(r2.messages[1]).toMatchObject({ blocks: [{ method: "label" }] });
    for (const r of [r1, r2]) {
      expect(r.messages[1]).toMatchObject({ blocks: [{ capturedAt: "2026-09-19T15:40:00.000Z", capturedTz: "America/Denver" }] });
    }
  });

  it.each([
    ["validated scannedAt + scan zone", "America/New_York", { scannedAt: "2026-09-19T10:00:00-06:00", tz: "America/Denver" },
      "2026-09-19T16:00:00.000Z"],
    ["future scannedAt falls back to server clock", "America/Denver", { scannedAt: "2026-09-19T23:00:00.000Z" },
      "2026-09-19T16:05:00.000Z"],
  ])("F-108 barcode stamps %s", async (_l, tz, att, capturedAt) => {
    const db = mkDb(catalog());
    const req = bcReq();
    const res = await runTurn(db.client, db.client, USER, { ...req, tz, attachment: { ...req.attachment, ...att } },
      { now: () => Date.parse("2026-09-19T16:05:00.000Z"), newId: ids() });
    expect(res.messages[1]).toMatchObject({ blocks: [{ capturedAt, capturedTz: "America/Denver" }] });
  });
});
