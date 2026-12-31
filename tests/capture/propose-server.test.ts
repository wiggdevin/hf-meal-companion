import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCapture } from "@/lib/ai/capture";
import { PROMPTS } from "@/lib/ai/prompts";
import { labelNutrientsSchema } from "@/lib/ai/schemas";
import { proposeRequestSchema } from "@/lib/capture/types";
import { proposeDraft } from "@/lib/server/capture";
import { syntheticJpegWithExif } from "@/tests/helpers/synthetic-images";
import {
  attestOpenRouter, BASE_HIT as HIT, BASE_REQ as REQ, BASE_RULES as RULES,
  makeProposeDb, nullPer100g, pngHeaderOnly, sizedPng as png, uId, UNREADABLE_LABEL,
} from "./_helpers";

const READ = { items: [{ label: "eggs", grams: 100, qty: 2, unit: "whole", confidence: 0.8 }], notes: [] };
const STAMP = { rulesVersion: 1, facts: { evidenceVersion: 1, build: null } };
const captureOk = vi.fn(async () => READ);
const captureCup = vi.fn(async () => ({ items: [{ label: "cottage cheese", grams: 227, qty: 1, unit: "cup", confidence: 0.7 }],
  notes: [] }));
const searchRes = (hits: unknown[]) => vi.fn(async () => ({ hits, queryClass: "generic", autoResolve: null, catalogVersion: "v1" }));
const searchOk = searchRes([HIT]);
const searchAuto = searchRes([{ ...HIT, score: 0.96 },
  { ...HIT, catalogFoodId: 8, revisionId: 80, description: "Egg, white, raw", score: 0.6 }]);
const searchOnion = searchRes([{ ...HIT, description: "Onions, raw", prefStatus: null, score: 0.96, policyCategories: ["onion_garlic"] },
  { ...HIT, catalogFoodId: 8, revisionId: 80, prefStatus: null, score: 0.6, policyCategories: [] }]);
const pngFetch = (w = 10, h = 10) => vi.fn(async () => ({ bytes: png(w, h), mimeType: "image/png" }));
const photoReq = (mediaPath = "media/u1/a.jpg") => ({ ...REQ, method: "photo" as const, text: undefined, mediaPath }) as never;
const labelReq = (uuid: string, ext = "jpg") => ({
  method: "label" as const, localDate: "2026-09-11", tz: "America/New_York", slot: "meal-1", mediaPath: `media/u1/${uuid}.${ext}`,
});
const call = (db: ReturnType<typeof makeProposeDb>, req: unknown, deps: Record<string, unknown>) =>
  proposeDraft(db.client, db.client, "u1", req as never, deps as never);
const runWith = (db: ReturnType<typeof makeProposeDb>, runCapture: unknown, searchFoods: unknown = searchOk) =>
  call(db, REQ, { runCapture, searchFoods });

beforeEach(() => { vi.unstubAllEnvs(); vi.stubEnv("CAPTURE_METHODS", "text,voice,label,photo"); captureOk.mockClear(); });
afterEach(() => { vi.restoreAllMocks(); });

describe("proposeDraft", () => {
  it("runs slot-less requests and blocks unattested photo/text and disabled methods before provider calls", async () => {
    const modelCall = vi.fn(async (_m: string, _p: { text?: string }[]) => ({
      text: JSON.stringify({ items: [], notes: [] }), inputTokens: 1, outputTokens: 1 }));
    const req = proposeRequestSchema.parse({ method: "text", localDate: "2026-09-11", tz: "America/New_York", text: "two eggs" });
    const out = await call(makeProposeDb(), req, { runCapture: (p: never, c: never) => runCapture(p, c, {
      sleep: async () => {}, callGemini: modelCall }) });
    expect(modelCall.mock.calls[0][1][1].text).toBe(JSON.stringify({ data: { text: "two eggs" }, localDate: "2026-09-11" }));
    expect(out).toMatchObject({ method: "text", items: [] });
    vi.stubEnv("GEMINI_BILLING_ATTESTED", "");
    const db = makeProposeDb(); const fetchOwned = vi.fn();
    await expect(call(db, photoReq(), { runCapture: captureOk, fetchOwnedObject: fetchOwned }))
      .rejects.toMatchObject({ status: 503, code: "nous_unconfirmed" });
    expect(fetchOwned).not.toHaveBeenCalled(); expect(db.inserts).toEqual([]);
    vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "");
    const unattested = vi.fn();
    await expect(call(makeProposeDb(), REQ, { runCapture: (p: never, c: never) => runCapture(p, c, { callGemini: unattested }) }))
      .rejects.toMatchObject({ status: 503, code: "nous_unconfirmed" });
    expect(unattested).not.toHaveBeenCalled();
    vi.stubEnv("CAPTURE_METHODS", "text");
    await expect(call(makeProposeDb(), photoReq(), { runCapture: captureOk }))
      .rejects.toMatchObject({ status: 404, code: "method_disabled" });
    expect(captureOk).not.toHaveBeenCalled();
  });
  it("enforces duplicate claims, stores ready drafts, frees on failure, and runs unguarded on claim errors", async () => {
    const pendingDb = makeProposeDb({ claim: { claimed: false, state: "pending", draft: null } });
    expect(await runWith(pendingDb, captureOk).catch((e) => e))
      .toMatchObject({ status: 409, code: "duplicate_request", aiCallId: null });
    expect(pendingDb.attempts).toEqual([]);
    const stored = { draftId: "draft-1", method: "text", items: [] };
    expect(await runWith(makeProposeDb({ claim: { claimed: false, state: "ready", draft: { ...stored, ...STAMP } } }), captureOk)).toEqual(stored);
    expect(captureOk).not.toHaveBeenCalled();
    const okDb = makeProposeDb(); const out = await runWith(okDb, captureOk);
    expect(okDb.attempts).toEqual([{ op: "update", row: expect.objectContaining({ state: "ready", draft: { ...out, ...STAMP, read: READ } }),
      match: expect.objectContaining({ user_id: "u1", purpose: "textToItems", claim_id: expect.any(String) }) }]);
    for (const [opts, code, cap] of [
      [{ constraintReads: [RULES, "error"] as const }, "policy_failed", undefined],
      [{ today: 100 }, "spend_cap", "100"],
    ] as const) {
      if (cap) vi.stubEnv("CAPTURE_DAILY_HARD_CAP", cap);
      const db = makeProposeDb(opts);
      await expect(runWith(db, captureOk)).rejects.toMatchObject({ code });
      expect(db.attempts).toEqual([{ op: "delete", match: expect.objectContaining({ user_id: "u1", claim_id: expect.any(String) }) }]);
    }
    vi.unstubAllEnvs(); vi.stubEnv("CAPTURE_METHODS", "text");
    for (const claim of ["error" as const, { claimed: false, state: "ready", draft: null }]) {
      captureOk.mockClear(); const db = makeProposeDb({ claim });
      await runWith(db, captureOk);
      expect(captureOk).toHaveBeenCalledTimes(1); expect(db.attempts).toEqual([]);
    }
  });
  it("never repeats a verdict from before the account's food rules changed", async () => {
    const opts: Parameters<typeof makeProposeDb>[0] = { ledger: true, constraints: { ...RULES, avoid_allergens: [] }, rulesRev: 4 };
    const db = makeProposeDb(opts);
    const first = await runWith(db, captureOk, searchAuto);
    expect(first.items[0].policy?.verdict).toBe("allowed");
    // The same words again: the kept draft, and no second model call.
    expect(await runWith(db, captureOk, searchAuto)).toEqual(first);
    expect(captureOk).toHaveBeenCalledTimes(1);
    opts.constraints = { ...RULES, avoid_allergens: ["egg"] }; opts.rulesRev = 5;
    const changed = await runWith(db, captureOk, searchAuto);
    expect(changed.items[0].policy?.verdict).toBe("blocked");
    expect(captureOk).toHaveBeenCalledTimes(2);
    expect(await runWith(db, captureOk, searchAuto)).toEqual(changed);
    expect(captureOk).toHaveBeenCalledTimes(2);
    // Whether the rules changed is not known: judge the food again.
    opts.rulesRev = "error";
    await runWith(db, captureOk, searchAuto);
    await runWith(db, captureOk, searchAuto);
    expect(captureOk).toHaveBeenCalledTimes(4);
  });
  it("judges the foods again when a food rule is saved while they are being judged", async () => {
    const opts: Parameters<typeof makeProposeDb>[0] = { constraints: { ...RULES, avoid_allergens: [] }, rulesRev: 4 };
    const answer = await searchAuto(), search = vi.fn(async () => answer);
    expect((await runWith(makeProposeDb(opts), captureOk, search)).items[0].policy?.verdict).toBe("allowed");
    expect(search).toHaveBeenCalledTimes(1);
    search.mockImplementationOnce(async () => { opts.constraints = { ...RULES, avoid_allergens: ["egg"] }; opts.rulesRev = 5; return answer; });
    expect((await runWith(makeProposeDb(opts), captureOk, search)).items[0].policy?.verdict).toBe("blocked");
    expect(search).toHaveBeenCalledTimes(3);
    // The clock cannot be read, or never stands still: one answer all the same, and no second model call.
    captureOk.mockClear();
    opts.rulesRev = "error";
    expect((await runWith(makeProposeDb(opts), captureOk, search)).items).toHaveLength(1);
    opts.rulesRev = 5; search.mockImplementation(async () => { opts.rulesRev = Number(opts.rulesRev) + 1; return answer; });
    expect((await runWith(makeProposeDb(opts), captureOk, search)).items).toHaveLength(1);
    expect([search.mock.calls.length, captureOk.mock.calls.length]).toEqual([8, 2]);
  });
  it("429s at hard cap with blocked ai_calls row, warns at soft cap, grounds, and propagates 422/policy errors", async () => {
    vi.stubEnv("CAPTURE_DAILY_HARD_CAP", "100");
    const hardDb = makeProposeDb({ today: 100 });
    await expect(call(hardDb, REQ, { runCapture: captureOk })).rejects.toMatchObject({ status: 429, code: "spend_cap" });
    expect(hardDb.inserts[0]).toMatchObject({ user_id: "u1", purpose: "textToItems", status: "blocked", model_id: "gemini-3.8-flash" });
    expect(hardDb.inserts[0].sdk_version).not.toBe("n/a");
    vi.unstubAllEnvs(); vi.stubEnv("CAPTURE_METHODS", "text"); vi.stubEnv("CAPTURE_DAILY_SOFT_CAP", "30");
    const warn = await runWith(makeProposeDb({ today: 31 }), captureOk);
    expect(warn.spend).toEqual({ usedToday: 31, softCap: 30 });
    expect(warn.notes.join(" ")).toMatch(/logged a lot today/);
    const resolved = await runWith(makeProposeDb(), captureOk, searchAuto);
    expect(resolved.method).toBe("text");
    expect(resolved.items[0]).toMatchObject({ seq: 0, label: "eggs", foodRefId: "ref-70", catalogFoodRevisionId: 70,
      qty: 2, unit: "whole", autoResolved: true, policy: { verdict: "allowed" } });
    const unresolved = await runWith(makeProposeDb(), captureOk);
    expect(unresolved.items[0]).toMatchObject({ foodRefId: null, catalogFoodRevisionId: null, autoResolved: false,
      alternatives: [{ foodRefId: "ref-70", catalogFoodRevisionId: 70, label: "Egg, whole, raw", score: 0.9, grams: 100,
        policy: { verdict: "allowed" } }] });
    await expect(runWith(makeProposeDb({ constraintReads: [null, "error"] }), captureOk, searchAuto))
      .rejects.toMatchObject({ code: "policy_failed" });
    class SchemaErr extends Error { status = 422; code = "schema_invalid"; }
    await expect(call(makeProposeDb(), REQ, { runCapture: async () => { throw new SchemaErr(); } }))
      .rejects.toMatchObject({ status: 422, code: "schema_invalid" });
  });
  // Firefox sends the current names; Intl.supportedValuesOf in Node lists only the older ones.
  it.each(["Asia/Kolkata", "Asia/Calcutta", "Europe/Kyiv", "America/Argentina/Buenos_Aires", "UTC"])("takes a meal from a phone in %s", async (tz) => {
    expect((await call(makeProposeDb(), { ...REQ, tz }, { runCapture: captureOk, searchFoods: searchOk })).items).toHaveLength(1);
  });
  it.each([
    ["banned policy category", { constraints: RULES }, { verdict: "blocked", reason: "category:onion_garlic" }],
    ["rule added while model ran", { constraintReads: [null, RULES] as const }, { verdict: "blocked", reason: "category:onion_garlic" }],
    ["no constraint_profiles row", {}, { verdict: "unverified" }],
  ])("applies constraint policy for %s", async (_name, opts, policy) => {
    expect((await runWith(makeProposeDb(opts), captureOk, searchOnion)).items[0].policy).toMatchObject(policy);
  });
  it("keeps the serving a label prints, whatever portions the search result has", async () => {
    const scan = (servingGrams: number, search: typeof searchOk, uuid: string) =>
      call(makeProposeDb({ portionRows: [{ id: 5, description: "1 whole", gram_weight: 143 }] }), labelReq(uuid), {
        runCapture: async () => ({ name: "Rice crackers", servingGrams, per100g: {} }), searchFoods: search, fetchOwnedObject: pngFetch() });
    for (const search of [searchOk, searchAuto]) {
      const [item] = (await scan(28, search, uId(8))).items;
      expect([item.grams, item.portionId, ...item.alternatives.map((a) => a.grams)].filter((v) => v !== null && v !== 28)).toEqual([]);
    }
    expect((await scan(0, searchOk, uId(9))).items[0]).toMatchObject({ grams: 143, portionId: 5 });
  });
  it("handles portion sizing and lookup errors without inventing 100 g per piece", async () => {
    const shrimp = async () => ({ items: [{ label: "shrimp", grams: 120, qty: 8, unit: "piece", confidence: 0.8 }], notes: [] });
    expect((await runWith(makeProposeDb({ portionRows: [{ id: 3, description: "1 large", gram_weight: 6 }] }), shrimp))
      .items[0]).toMatchObject({ grams: 120, portionId: null });
    expect((await runWith(makeProposeDb({ portionRows: [{ id: 4, description: "0.5 cup", gram_weight: 113 }] }), captureCup))
      .items[0]).toMatchObject({ grams: 226, portionId: 4 });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await runWith(makeProposeDb({ portionsError: true }), captureCup)).items[0].grams).toBe(227);
    expect(spy).toHaveBeenCalledWith("catalog_portions read failed", { revisionId: 70, error: { message: "boom" } });
  });
  it.each([
    ["another uid", {}, "media/u2/a.jpg", 403, "media_not_owned",
      vi.fn(async () => { throw Object.assign(new Error("nope"), { status: 403, code: "media_not_owned" }); })],
    ["no live row", { mediaObject: null }, "media/u1/a.jpg", 403, "media_not_owned", pngFetch()],
    ["tombstoned row", { mediaObject: { path: "media/u1/a.jpg", user_id: "u1", deleted_at: "2026-09-10T00:00:00.000Z" } },
      "media/u1/a.jpg", 403, "media_not_owned", pngFetch()],
    ["read error", { mediaObjectError: true }, "media/u1/a.jpg", 503, "provider_unavailable", pngFetch()],
  ])("rejects photo with %s without calling model", async (_why, opts, mediaPath, status, code, fetchOwned) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(call(makeProposeDb(opts), photoReq(mediaPath), { runCapture: captureOk, fetchOwnedObject: fetchOwned }))
      .rejects.toMatchObject({ status, code });
    if (_why !== "another uid") expect(fetchOwned).not.toHaveBeenCalled();
    expect(captureOk).not.toHaveBeenCalled();
  });
  it("strips EXIF/GPS, rejects bad/large photos, moves cut words to notes, and dates cap by stored zone or UTC", async () => {
    const capture = vi.fn(async (_p: { media?: { bytes: Uint8Array } }) => ({ items: [], notes: [] }));
    const jpeg = syntheticJpegWithExif();
    expect(Buffer.from(jpeg).toString("latin1")).toContain("GPS_LAT_LONG");
    await call(makeProposeDb(), photoReq(), { runCapture: capture, searchFoods: searchOk,
      fetchOwnedObject: async () => ({ bytes: jpeg, mimeType: "image/jpeg" }) });
    const sent = Buffer.from(capture.mock.calls[0][0].media!.bytes).toString("latin1");
    expect(sent).not.toContain("Exif"); expect(sent).not.toContain("GPS_LAT_LONG"); expect(sent.endsWith("\xff\xd9")).toBe(true);
    capture.mockClear();
    await expect(call(makeProposeDb(), photoReq("media/u1/a.png"), { runCapture: capture,
      fetchOwnedObject: async () => ({ bytes: pngHeaderOnly(10, 10), mimeType: "image/png" }) }))
      .rejects.toMatchObject({ status: 415, code: "unsupported_media" });
    const big = new Uint8Array(2.5 * 1024 * 1024 + 1); big.set(jpeg);
    await expect(call(makeProposeDb(), photoReq(), { runCapture: capture,
      fetchOwnedObject: async () => ({ bytes: big, mimeType: "image/jpeg" }) }))
      .rejects.toMatchObject({ status: 413, code: "too_large" });
    expect(capture).not.toHaveBeenCalled();
    const search = searchRes([HIT]);
    const out = await call(makeProposeDb(), photoReq(), { runCapture: async () => ({
      items: [{ label: "pineapple chunks", grams: 120, qty: 6, unit: "piece", confidence: 0.8 }], notes: [] }),
    searchFoods: search, fetchOwnedObject: pngFetch() });
    expect((search.mock.calls[0] as unknown[])[1]).toMatchObject({ q: "pineapple" });
    expect(out.notes).toContain("pineapple chunks: chunks");
    await expect(call(makeProposeDb(), { ...REQ, tz: "Nope/Nope" }, { runCapture: captureOk }))
      .rejects.toMatchObject({ status: 400, code: "bad_request" });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(call(makeProposeDb({ todayError: true }), REQ, { runCapture: captureOk }))
      .rejects.toMatchObject({ status: 503, code: "provider_unavailable" });
    expect(captureOk).not.toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalledWith("ai_calls_today failed", { userId: "u1", error: { message: "boom" } });
    const denver = makeProposeDb({ timeZone: "America/Denver" });
    await call(denver, { ...REQ, tz: "Pacific/Kiritimati" }, { runCapture: captureOk, searchFoods: searchOk });
    expect(denver.rpc).toHaveBeenCalledWith("ai_calls_today", { p_user_id: "u1", p_tz: "America/Denver" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const utc = makeProposeDb();
    await call(utc, { ...REQ, tz: "Pacific/Kiritimati" }, { runCapture: captureOk, searchFoods: searchOk });
    expect(utc.rpc).toHaveBeenCalledWith("ai_calls_today", { p_user_id: "u1", p_tz: "UTC" });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("capture cap"));
  });
  it("blocks label allergens, emits label warnings, merges evidence/checks, and reads grounded ingredients", async () => {
    const labelOut = async (opts: Parameters<typeof makeProposeDb>[0], name: string, text: string, uuid: string, search = searchOk) =>
      call(makeProposeDb(opts), labelReq(uuid), { runCapture: async () => ({ name, servingGrams: 30, per100g: {}, ingredientsText: text }),
        searchFoods: search, fetchOwnedObject: pngFetch() });
    const apple = await labelOut({ constraints: RULES }, "Snack Bar", "apples, water", uId(2));
    expect([apple.items[0].policy, apple.labelFood?.allergenTags, apple.draftId])
      .toMatchObject([{ verdict: "blocked", reason: "allergen:apple" }, ["apple"], uId(2)]);
    const warned = await labelOut({ constraints: { ...RULES, avoid_allergens: ["dairy", "sesame", "gluten"] } },
      "Rice crackers", "Rice flour, sunflower oil, sesame seeds, salt.", uId(3));
    expect(warned.labelFood?.allergenWarnings).toEqual([
      { allergen: "dairy", outcome: "absent", text: "No dairy listed on the label" },
      { allergen: "sesame", outcome: "present", text: "Contains sesame" },
      { allergen: "gluten", outcome: "unknown", text: expect.stringMatching(/^No gluten listed, but labels need not declare it/) },
    ]);
    expect(warned.items[0].policy).toMatchObject({ verdict: "blocked", reason: "allergen:sesame" });
    expect(JSON.stringify(warned.labelFood).toLowerCase()).not.toContain("safe");
    const ev = await labelOut({ constraints: { ...RULES, avoid_allergens: ["sesame"] },
      evidenceRows: [{ food_key: "catalog_revision:70", allergen: "sesame", level: "listed", label_complete: false }] },
    "Rice crackers", "Rice flour, sunflower oil, salt.", uId(4));
    expect(ev.items[0].policy).toMatchObject({ verdict: "blocked", reason: "allergen:sesame" });
    expect(ev.labelFood?.allergenWarnings).toContainEqual({ allergen: "sesame", outcome: "present", text: "Contains sesame" });
    const chk = await labelOut({ constraints: { ...RULES, avoid_allergens: ["mustard"] },
      checkRows: [{ food_key: "catalog_revision:70", allergen: "mustard" }] },
    "Rice crackers", "Rice flour, sunflower oil, salt.", uId(5), searchAuto);
    expect(chk.items[0].policy).toMatchObject({ verdict: "allowed" });
    for (const [avoid, ingredientRows, policy] of [
      [["mustard"], [{ seq: 1, raw_text: "Water, mustard seed, vinegar.", allergen_tags: null }],
        { verdict: "blocked", reason: "allergen:mustard" }],
      [["dairy"], [{ seq: 1, name: "Water", raw_text: "Water, rice, salt.", allergen_tags: [] }], { verdict: "allowed" }],
      [["dairy"], [{ seq: 1, name: "Water", raw_text: "Water, rice, salt.", allergen_tags: [] },
        { seq: 2, name: "rice", raw_text: "rice", allergen_tags: [] }], { verdict: "unverified" }],
    ] as const) {
      expect((await runWith(makeProposeDb({ constraints: { ...RULES, avoid_allergens: [...avoid] },
        ingredientRows: [...ingredientRows] }), captureOk, searchAuto)).items[0].policy).toMatchObject(policy);
    }
  });
});

describe("an unreadable label", () => {
  const READABLE = { labelReadable: true, name: "Pear pouch", servingGrams: 90, per100g: nullPer100g({ energy_kcal: 60 }),
    ingredientsText: "pear" };
  const REQ_L = labelReq(uId(5), "png");
  it("requires labelReadable, rejects false with 422 on both providers, and accepts readable labels", async () => {
    const { labelReadable: _omit, ...rest } = READABLE;
    expect([labelNutrientsSchema.safeParse(rest).success, labelNutrientsSchema.safeParse(UNREADABLE_LABEL).success]).toEqual([false, true]);
    expect(PROMPTS.labelToNutrients.system).toMatch(/labelReadable to false/);
    expect(PROMPTS.labelToNutrients.system).toMatch(/Never invent a product/);
    vi.stubEnv("CAPTURE_METHODS", "label");
    const errSpy = vi.spyOn(console, "error"); const warnSpy = vi.spyOn(console, "warn");
    const search = searchRes([]); const fetchOwned = pngFetch(64, 64);
    const runL = (deps: Record<string, unknown>) => call(makeProposeDb({ timeZone: REQ_L.tz }), REQ_L, {
      fetchOwnedObject: fetchOwned, searchFoods: search,
      runCapture: (p: never, c: never) => runCapture(p, c, { sleep: async () => {}, ...deps }) });
    await expect(runL({ callGemini: async () => ({ text: JSON.stringify(UNREADABLE_LABEL), inputTokens: 1, outputTokens: 1 }) }))
      .rejects.toMatchObject({ status: 422, code: "schema_invalid" });
    expect(errSpy).not.toHaveBeenCalled(); expect(warnSpy).not.toHaveBeenCalled();
    attestOpenRouter(); const callGemini = vi.fn();
    const send = vi.fn(async () => ({ text: JSON.stringify(UNREADABLE_LABEL), inputTokens: 1, outputTokens: 1, costUsd: 0 }));
    await expect(runL({ callGemini, openRouterDeps: { send } })).rejects.toMatchObject({ status: 422, code: "schema_invalid" });
    expect(send).toHaveBeenCalledTimes(1); expect(callGemini).not.toHaveBeenCalled(); expect(search).not.toHaveBeenCalled();
    vi.unstubAllEnvs(); vi.stubEnv("CAPTURE_METHODS", "label");
    const ok = await runL({ callGemini: async () => ({ text: JSON.stringify(READABLE), inputTokens: 1, outputTokens: 1 }) });
    expect([ok.labelFood?.name, ok.items.length]).toEqual(["Pear pouch", 1]);
  });
});
