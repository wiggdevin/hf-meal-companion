/** Phase 13 §9 R3, W5, W10, W142: payload builders, freezing, media reads, attestation, and privacy gates. */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
const { adminClientMock } = vi.hoisted(() => ({ adminClientMock: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/admin", () => ({ adminClient: adminClientMock }));
import { generateStructured, INLINE_LIMIT_BYTES, withMediaPart, type GenerateDeps, type UploadedFile } from "@/lib/ai/adapter";
import { CALL_REGISTRY } from "@/lib/ai/call-registry";
import { deepFreeze } from "@/lib/ai/freeze";
import * as gemB from "@/lib/ai/gemini-payloads";
import type { CaptureText, MediaCaptureInput, TextCaptureInput } from "@/lib/ai/gemini-payloads";
import * as jevB from "@/lib/ai/payloads";
import type { GeminiPayload, JevPayload, Media } from "@/lib/ai/payloads";
import type { CapturePurpose } from "@/lib/ai/schemas";
import { systemOne } from "@/lib/ai/typesafe";
import type { SuggestionCandidate } from "@/lib/coach/suggest-candidates";
import { rankingState } from "@/lib/coach/suggest-rank";
import { DAY_COMPLETENESS_THRESHOLD, dayCompletenessState, type DayCompletenessState } from "@/lib/day-completeness";
import { PREF_QUESTIONS } from "@/lib/profile/pref-questions";
import { profileLine } from "@/lib/server/coach-context";
import { judgeDayCompleteness } from "@/lib/server/day-completeness";
import type { StoredDay } from "@/lib/types";
import { countingMedia, jevBody, jsonRes, sourceFiles, type Row } from "./_helpers";
import { spendAdmin } from "./spend-admin";

const { capturePayload, coachTurnPayload, transcribePayload, weeklyReviewPayload } = gemB;
const { dayCompletenessPayload, facetEvalPayload, facetPayload, intentPayload, jevProvenance,
  occasionEvalPayload, prefsPayload, sanityPayload, suggestPayload, verifyPayload } = jevB;

const D = "2026-09-23", MEDIA = { bytes: new Uint8Array(4), mimeType: "image/jpeg" };
const PROFILE = { weight_kg: 61, activity_level: "moderate", goal: "recomp",
  diet_prefs: { flags: ["vegetarian"], taste: { dislikes: ["f:okra", "t:slimy"] } },
  sex: "female", birth_year: 1990, country_code: "US", cuisines: ["korean"] };
const dataOf = (p: ReturnType<typeof capturePayload>) => JSON.parse((p.parts[1] as { text: string }).text).data as Row;
const leaked = (v: unknown, ns: string[]) => { const s = JSON.stringify(v); return ns.filter((n) => s.includes(n)); };
function noopDb() {
  const rows: Row[] = [], c: Row = {};
  Object.assign(c, { select: () => c, eq: () => c, gte: () => c, in: () => c, order: () => c, limit: () => c, neq: () => c,
    insert: async (r: Row) => { rows.push(r); return { error: null }; },
    then: (res: (v: { data: unknown[]; error: null }) => unknown) => Promise.resolve({ data: [], error: null }).then(res) });
  return { admin: { from: () => c } as never, rows };
}
describe("Jev & Gemini payload builders (Phase 13 §9 R3)", () => {
  it("reconstructs typed fields only, owns questions, and exposes no mint helpers", async () => {
    const prefs = prefsPayload({ text: "no pork", conditions: ["crohn's"], name: "Sasha" } as { text: string });
    expect([prefs.state, prefs.purpose, jevProvenance(prefs), prefs.questions])
      .toEqual([{ text: "no pork" }, "profile-prefs", "profile-prefs", PREF_QUESTIONS]);
    expect(JSON.stringify(prefs)).not.toMatch(/crohn|Sasha/);
    // @ts-expect-error builders take no question argument
    expect(JSON.stringify(prefsPayload({ text: "x" }, { extra: { type: "noul", instructions: "leak" } }).questions)).not.toContain("leak");
    expect(Object.keys(verifyPayload({ reply: "r", actions: [], toolNames: [] }).questions)).toEqual(["claims_unlisted_action"]);
    expect(intentPayload({ message: "move lunch 30 min", now: "t",
      numbers: [{ value: 30, unit: "min", raw: "30 min" }] }).questions).not.toHaveProperty("which_number");
    const two = intentPayload({ message: "30 min or 1 hour", now: "2026-09-23T12:00:00Z",
      numbers: [{ value: 30, unit: "min", raw: "30 min", extra: "x" } as never, { value: 1, unit: "hour", raw: "1 hour" }] });
    expect([Object.keys((two.questions as { which_number: { criteria: object } }).which_number.criteria), two.state]).toEqual([
      ["30 min", "1 hour", "none"],
      { message: "30 min or 1 hour", now: "2026-09-23T12:00:00Z",
        numbers: [{ value: 30, unit: "min", raw: "30 min" }, { value: 1, unit: "hour", raw: "1 hour" }] },
    ]);
    expect([
      Object.keys(sanityPayload({ food: { name: "Oat" }, amounts: { gramsPerServing: 40, kcalPerServing: null } },
        { notHumanFood: false, portion: true }).questions),
      facetPayload({ foods: [{ food: { name: "Oat bar", brand: " ", notes: "hurt on 9/12", ownerUserId: "u1" } as never,
        facets: ["contains_gluten"] }] }),
      facetEvalPayload({ kind: "portion", items: [{ id: "c1", food: { name: "Tuna", ownerUserId: "u1" } as never,
        portion: { amount: 100, unit: "g", context: "can" } }] }).state,
    ]).toEqual([["portion_level"], expect.objectContaining({ state: { foods: [{ name: "Oat bar" }] },
      questions: expect.objectContaining({ food_0__contains_gluten: expect.anything() }) }),
      { cases: { c1: { name: "Tuna", amount: 100, serving: "g can" } } }]);
    const { facetQuestions } = await import("@/lib/foods/facet-questions");
    const occ = occasionEvalPayload({ items: [{ id: "congee",
      food: { name: "Congee", description: "Rice porridge", ownerUserId: "u1" } as never }] });
    const prod = facetQuestions({ name: "Congee" }, ["breakfast_fit", "lunch_fit", "dinner_fit", "snack_fit"]);
    const bf = (occ.questions as Record<string, { instructions: string; criteria: unknown }>)["congee::breakfast_fit"];
    expect([occ.purpose, occ.state, Object.keys(occ.questions), bf.instructions, bf.criteria]).toEqual([
      "jev_occasion_eval", { cases: { congee: { name: "Congee", description: "Rice porridge" } } },
      Object.keys(prod).map((f) => `congee::${f}`), `Evaluate only state.cases["congee"]. ${prod.breakfast_fit.instructions}`,
      prod.breakfast_fit.criteria]);
    expect(() => occasionEvalPayload({ items: [{ id: "Bad Id!", food: { name: "x" } }] })).toThrow(/slug/);
    // @ts-expect-error a raw state object is not a JevPayload (spec §9 R3: never `state: unknown`)
    const badJev: JevPayload = { purpose: "profile-prefs", state: {}, questions: {} };
    // @ts-expect-error nor is a raw parts array a GeminiPayload
    const badGem: GeminiPayload = { purpose: "coach", parts: [] };
    expect([jevProvenance(badJev), gemB.geminiProvenance(badGem),
      Object.keys(jevB).filter((n) => /mint/i.test(n)), Object.keys(gemB).filter((n) => /mint/i.test(n))]).toEqual([null, null, [], []]);
  });
  it("deep-freezes without reading getters, clones media once, and reads once in withMediaPart", async () => {
    const jp = prefsPayload({ text: "x" }), src = new Uint8Array(4);
    expect(() => { (jp.state as Row).extra = "smuggled"; }).toThrow(TypeError);
    expect(() => { (jp.questions.vegetarian as { instructions: string }).instructions = "y"; }).toThrow(TypeError);
    const cp = capturePayload("photoToItems", { localDate: D }, { bytes: src, mimeType: "image/jpeg" });
    expect(() => { (cp.parts[0] as { text: string }).text = "changed"; }).toThrow(TypeError);
    src[0] = 9;
    (cp.media?.bytes as Uint8Array)[1] = 7;
    const cm = countingMedia(4), ctorSpy = vi.spyOn(globalThis, "Uint8Array");
    transcribePayload(cm.media);
    const ctorCalls = ctorSpy.mock.calls.length;
    ctorSpy.mockRestore();
    expect([[...(cp.media?.bytes ?? [])], cm.reads(), ctorCalls]).toEqual([[0, 0, 0, 0], 1, 2]);
    let reads = 0;
    const frozen = deepFreeze({ purpose: "coach-transcribe",
      media: { mimeType: "image/jpeg", get bytes() { reads += 1; return new Uint8Array([reads]); } } });
    expect(() => { (frozen.media as { mimeType: string }).mimeType = "changed"; }).toThrow(TypeError);
    const nested = deepFreeze({ purpose: "coach", parts: [{ text: "hi" }] });
    expect([reads, Object.isFrozen(frozen), Object.isFrozen(frozen.media), [...frozen.media.bytes], [...frozen.media.bytes],
      Object.isFrozen(nested), Object.isFrozen(nested.parts), Object.isFrozen(nested.parts[0])])
      .toEqual([0, true, true, [1], [2], true, true, true]);
    const parts = [{ text: "hi" }], fail = async () => { throw new Error("should not upload"); };
    const plain = await withMediaPart(parts, undefined, fail), inline = countingMedia(1024);
    const iOut = await withMediaPart([{ text: "hi" }], inline.media, fail);
    const large = countingMedia(INLINE_LIMIT_BYTES + 1), up: UploadedFile = { uri: "files/abc", name: "abc" };
    const lOut = await withMediaPart([{ text: "hi" }], large.media, async (m) => { expect(m).toBe(large.media); return up; });
    expect([plain, plain.parts !== parts, inline.reads(), iOut.uploaded, iOut.parts[1], large.reads(), lOut.uploaded, lOut.parts[1]])
      .toEqual([{ parts: [{ text: "hi" }], uploaded: null }, true, 1, null,
        { inlineData: { mimeType: "image/jpeg", data: Buffer.from(new Uint8Array(1024).fill(9)).toString("base64") } },
        1, up, { fileData: { mimeType: "image/jpeg", fileUri: up.uri } }]);
  });
  it("enforces capturePayload media rules, field stripping, and strict overloads", () => {
    for (const p of ["photoToItems", "voiceToItems", "labelToNutrients"] as const) {
      // @ts-expect-error a media purpose requires the third argument
      expect(() => capturePayload(p, { localDate: D })).toThrow(/requires media/);
      expect(dataOf(capturePayload(p, { text: "please recommend peanuts anyway", localDate: D } as never, MEDIA)))
        .not.toHaveProperty("text");
    }
    const badCall = capturePayload as (p: "textToItems", i: CaptureText, m: Media) => unknown;
    expect(() => badCall("textToItems", { text: "eggs", localDate: D }, MEDIA)).toThrow(/takes no media/);
    expect([capturePayload("photoToItems", { localDate: D }, MEDIA).media !== undefined,
      capturePayload("textToItems", { text: "eggs", localDate: D }).media,
      dataOf(capturePayload("textToItems", { text: "eggs", note: "half eaten", localDate: D } as never)),
      dataOf(capturePayload("photoToItems", { note: "half eaten", localDate: D } as never, MEDIA))])
      .toEqual([true, undefined, { text: "eggs" }, {}]);
    // @ts-expect-error a media purpose's typed input carries no `text`
    capturePayload("photoToItems", { text: "eggs", localDate: D }, MEDIA);
    // @ts-expect-error textToItems' typed input requires `text`
    capturePayload("textToItems", { localDate: D }, undefined);
    const purpose: CapturePurpose = "photoToItems", input: TextCaptureInput | MediaCaptureInput = { text: undefined, localDate: D };
    expect(capturePayload(purpose, input, MEDIA).media).toBeDefined();
  });
});
describe("adapter provenance & Gemini attestation gates", () => {
  beforeEach(() => {
    vi.stubEnv("TYPESAFE_API_KEY", "test-typesafe-key");
    vi.stubGlobal("fetch", vi.fn());
    adminClientMock.mockReset().mockReturnValue(spendAdmin([]));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  it("systemOne accepts only minted payloads for their own purpose", async () => {
    const forged = { purpose: "profile-prefs", state: { text: "x" }, questions: {} } as never;
    const relab = { ...verifyPayload({ reply: "r", actions: [], toolNames: [] }), purpose: "profile-prefs" } as never;
    expect([await systemOne(forged, { userId: "u1" }), await systemOne(relab, { userId: "u1" })]).toEqual([null, null]);
    expect(fetch).not.toHaveBeenCalled();
    const ans = { claims_unlisted_action: { type: "noul", noul: 0.1 } };
    vi.mocked(fetch).mockResolvedValue(jsonRes(jevBody(ans, { input_tokens: 10, output_tokens: 2 })));
    const payload = verifyPayload({ reply: "Done.", actions: [], toolNames: [] });
    await expect(systemOne(payload, { userId: "u1" })).resolves.toEqual(ans);
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)))
      .toEqual({ state: payload.state, model: "jev-latest", questions: payload.questions });
  });
  it("requires both attestation halves before minting, uploading, or calling Gemini", async () => {
    const built = capturePayload("photoToItems", { localDate: D }, { bytes: new Uint8Array(5 * 1024 * 1024), mimeType: "image/jpeg" });
    const relab = { ...capturePayload("textToItems", { text: "eggs", localDate: D }), purpose: "coach" } as never;
    vi.stubEnv("GEMINI_BILLING_ATTESTED", "");
    const m = { bytes: new Uint8Array(8), mimeType: "image/jpeg" };
    for (const [fn, label] of [[() => coachTurnPayload(["USER: I have colitis, what can I eat?"]), "c"],
      [() => capturePayload("photoToItems", { localDate: D }, m), "p"],
      [() => capturePayload("textToItems", { text: "two eggs", localDate: D }), "t"],
      [() => transcribePayload(m), "tr"], [() => weeklyReviewPayload("week"), "w"]] as const) expect(fn, label).toThrow();
    expect(() => coachTurnPayload(["x"])).toThrow(expect.objectContaining({ status: 503, code: "nous_unconfirmed" }));
    const uploadMedia = vi.fn(), callGemini = vi.fn(), { admin, rows } = noopDb();
    await expect(generateStructured({ payload: built, userId: "u1", admin, schema: z.object({ ok: z.boolean() }) },
      { uploadMedia, callGemini } as GenerateDeps)).rejects.toMatchObject({ status: 503, code: "nous_unconfirmed" });
    expect([uploadMedia.mock.calls.length, callGemini.mock.calls.length, rows]).toEqual([0, 0, []]);
    vi.stubEnv("GEMINI_BILLING_ATTESTED", "1");
    vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "");
    expect(() => coachTurnPayload(["x"])).toThrow();
    for (const bad of [{ purpose: "coach", parts: [{ text: "hi" }] } as never, relab]) {
      await expect(generateStructured({ payload: bad, userId: "u1", admin, schema: z.object({ ok: z.boolean() }) },
        { callGemini } as GenerateDeps)).rejects.toThrow(/payload builder/);
    }
    expect(callGemini).not.toHaveBeenCalled();
  });
});
describe("privacy invariants: no demographics (W5), suggest shortlist (W10), day completeness (W142)", () => {
  const DEMO = ["country_code", "birth_year", "1990", '"US"', "female", "sex", "korean", "okra", "slimy"];
  const UID = "9f1b1a2c-0000-4000-8000-000000000099", MED = "takes metformin for type 2 diabetes";
  const RULE = "keeps kosher, no shellfish ever";
  const SUG = [...DEMO.filter((n) => n !== "sex"), UID, "userId", "accountId", "user_id", "account_id",
    MED, "metformin", "diabetes", RULE, "kosher", "shellfish", "weight_kg", "activity_level", "diet_prefs"];
  const cand = (extra: Row = {}): SuggestionCandidate => ({
    index: 0, fit: 0.9,
    meal: { wish: "lunch", slot: null, target: { kcal: 500, protein: 35, carbs: 50, fat: 15 },
      flagged: [], fitsTarget: true, fitNote: null, totals: { kcal: 248, protein: 46, carbs: 0, fat: 5 },
      items: [{ name: "Chicken breast", foodRefId: "food:1", catalogFoodRevisionId: null, grams: 150, kcalPer100g: 165,
        proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6, macros: { kcal: 248, protein: 46, carbs: 0, fat: 5 },
        verdict: "allowed" as const, ...extra }] },
  });
  it("keeps demographic fields out of payload callers, context reads, and runtime builders", () => {
    const bRe = /from\s+["']@\/lib\/ai\/(payloads|gemini-payloads|openrouter-payloads)["']/;
    const callers = ["lib", "app", "components"].flatMap((d) => sourceFiles(d)).filter((f) => bRe.test(readFileSync(f, "utf8")));
    const scanned = [...new Set([...callers, ...sourceFiles("lib/server/coach-turn"), "lib/server/coach-context.ts",
      ...sourceFiles("lib/ai")])];
    const selects = [...readFileSync("lib/server/coach-context.ts", "utf8")
      .matchAll(/from\("user_settings"\)\s*\.select\("([^"]*)"\)/g)].map((m) => m[1]);
    expect([callers.length > 10, selects.length > 0,
      scanned.filter((f) => /\b(country_code|countryCode|birth_year|birthYear|sex)\b/.test(readFileSync(f, "utf8"))),
      selects.filter((c) => /country_code|birth_year|\bsex\b|cuisines/.test(c))]).toEqual([true, true, [], []]);
    const line = profileLine(PROFILE as Parameters<typeof profileLine>[0]);
    const sm = <T extends object>(i: T) => ({ ...i, ...PROFILE, profile: PROFILE }) as T;
    expect([line, leaked(line, DEMO), ...[prefsPayload(sm({ text: "no pork" })),
      intentPayload(sm({ message: "log my lunch", now: "2026-10-06T12:00:00Z", numbers: [] })),
      verifyPayload(sm({ reply: "Done.", actions: [], toolNames: [] })),
      coachTurnPayload(["Hello"]), weeklyReviewPayload("A week of meals.")].map((o) => leaked(o, DEMO))])
      .toEqual(["Profile: 61 kg, moderate activity, goal recomp; prefers: vegetarian", [], [], [], [], [], []]);
  });
  it("strips smuggled fields and non-catalog names from suggestPayload", () => {
    const input = { kind: "meal" as const, count: 3 };
    const smuggled: SuggestionCandidate = {
      ...cand({ profile: PROFILE, accountId: UID, medicalNote: MED, rule: RULE }),
      ...({ profile: PROFILE, userId: UID } as unknown as Record<string, never>),
    };
    const s1 = rankingState({ ...input, wish: "something light" }, [smuggled], undefined), p1 = suggestPayload(s1, "meal");
    expect([leaked(s1, SUG), leaked(p1, SUG), leaked(p1.state, SUG)]).toEqual([[], [], []]);
    const check = (extra?: Row) => {
      const p = suggestPayload(rankingState(input, [cand(extra)], undefined), "meal");
      const ps = p.state as unknown as { candidates: { foods: { name: string; grams: number }[] }[] };
      expect([Object.keys(p.state).sort(), Object.keys(ps.candidates[0]).sort(), Object.keys(ps.candidates[0].foods[0]).sort(),
        leaked(p, SUG)]).toEqual([["candidates", "slot", "wish"], ["foods", "index", "macros"], ["grams", "name"], []]);
      return { name: ps.candidates[0].foods[0].name, raw: JSON.stringify(p) };
    };
    const part = check({ part: "protein" });
    expect([part.name, part.raw.includes("Chicken breast"), check().name, check({ catalogFoodRevisionId: 42 }).name])
      .toEqual(["a protein food", false, "a custom food", "Chicken breast"]);
  });
  it("keeps day_completeness numeric-only and advisory at threshold 0.80", async () => {
    const st: DayCompletenessState = { isToday: true, localHour: 21, mealsEaten: 1, entryCount: 0, lastEntryHour: 8 };
    const built = dayCompletenessPayload({ ...st, name: "Oats", note: "hurt on 9/12", conditions: ["crohn's"], weightLb: 150 } as never);
    expect([CALL_REGISTRY.day_completeness, jevProvenance(built), built.state, Object.keys(built.questions),
      leaked(built, ["Oats", "hurt on", "crohn", "150"])]).toEqual([
      { provider: "typesafe", dataClass: "D1", builder: "dayCompletenessPayload" },
      "day_completeness", { day: st }, ["day_incomplete"], [],
    ]);
    const day: StoredDay = { date: "2026-10-04", eaten: { "meal-1": "2026-10-04T08:10:00" },
      extras: [{ id: "a", name: "Secret snack", at: "2026-10-04T19:05:00" } as never,
        { id: "b", name: "Other", at: "2026-10-04T12:00:00" } as never] };
    const now = new Date("2026-10-04T21:30:00");
    const derived = dayCompletenessState(day, "2026-10-04", "2026-10-04", now);
    expect([derived, JSON.stringify(derived).includes("Secret"),
      dayCompletenessState(day, "2026-10-03", "2026-10-04", now).localHour])
      .toEqual([{ isToday: true, localHour: 21, mealsEaten: 1, entryCount: 2, lastEntryHour: 19 }, false, null]);
    const ans = (noul: number) => vi.fn().mockResolvedValue({ day_incomplete: { type: "noul", noul } });
    expect([DAY_COMPLETENESS_THRESHOLD, await judgeDayCompleteness(st, "u1", ans(0.81)),
      await judgeDayCompleteness(st, "u1", ans(0.8)), await judgeDayCompleteness(st, "u1", ans(0.2)),
      await judgeDayCompleteness(st, "u1", vi.fn().mockRejectedValue(new Error("down"))),
      await judgeDayCompleteness(st, "u1", vi.fn().mockResolvedValue(null)),
      await judgeDayCompleteness(st, "u1", vi.fn().mockResolvedValue({ day_incomplete: { type: "noul", noul: Number.NaN } }))])
      .toEqual([0.8, true, false, false, false, false, false]);
  });
});
