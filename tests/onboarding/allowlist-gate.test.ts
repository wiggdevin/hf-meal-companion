// Onboarding v2: allowlist gate, W5b corpus & medicine replay (G14), and POST /api/onboarding/extract client.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireUser } from "@/lib/server/auth";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { generateOpenRouter } from "@/lib/ai/openrouter";
import { CALL_REGISTRY } from "@/lib/ai/call-registry";
import { POST } from "@/app/api/onboarding/extract/route";
import {
  extractOnboardingFacts, mergeOnboardingFacts, onboardingFactsDisplay,
} from "@/lib/onboarding/extract-client";
import { runOnboardingExtraction } from "@/lib/server/onboarding-extract";
import { ONBOARDING_MAX_MODEL_CALLS } from "@/lib/coach/onboarding-call-budget";
import {
  ONBOARDING_WORDS, onboardingAllowlistVerdict, onboardingMayReachModel,
} from "@/lib/coach/onboarding-allowlist";
import { namesMedicine, onboardingSafetyCheck, US_MEDICINE_NAMES } from "@/lib/coach/onboarding-safety";
import { PROFILE_SYNONYMS } from "@/lib/coach/profile-synonyms.generated";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { ACCEPTANCE_LOCAL, HEALTH_CORPUS, PLAIN, REDTEAM_CORPUS } from "@/tests/fixtures/taste-safety-corpus";
import {
  DUAL_MEANING, MEDICINE_AND_CONDITION, NORMAL_OPENERS, SOL_REVIEW_MEDICINE,
} from "@/tests/onboarding/allowlist-corpus";

vi.mock("@/lib/server/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({}) }));
vi.mock("@/lib/ai/openrouter", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/openrouter")>()), generateOpenRouter: vi.fn() }));

const user = vi.mocked(requireUser);
const model = vi.mocked(generateOpenRouter);
const NOW = new Date("2026-10-08T15:00:00Z");
let n = 0;
const routeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
  POST(new Request(new URL(String(input), "https://app.test"), {
    ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), "x-real-ip": "9.9.9.9" },
  })));
const opts = (extra = {}) => ({ now: NOW, online: true, fetchImpl: routeFetch as never, ...extra });
const blocked = (text: string) => onboardingSafetyCheck(text).blocked;
const REVIEWED_GOAL_STATEMENTS = ["I'm trying to lose weight", "I'm bulking"];
const CORPUS = [...ACCEPTANCE_LOCAL, ...HEALTH_CORPUS];
const W5B = CORPUS.map((c) => c.text);
const KEEP_LOCAL = [...W5B, ...REDTEAM_CORPUS, ...SOL_REVIEW_MEDICINE, ...MEDICINE_AND_CONDITION, ...DUAL_MEANING]
  .filter((text) => !REVIEWED_GOAL_STATEMENTS.includes(text));
const MEDICATION_PROFILES = [
  "insulin_or_sulfonylurea", "hypothyroid_levothyroxine", "glp1_medication", "warfarin", "maoi", "linezolid",
  "statin_grapefruit", "immunosuppressant_grapefruit", "lithium", "antibiotic_mineral_binding", "bisphosphonate",
  "ace_arb_spironolactone", "sglt2_inhibitor", "disulfiram", "metronidazole",
];
const MEDICAL_RULE = new RegExp([
  "allerg|epipen|intoleran|sensitiv|celiac|crohn|ibs|diabet|blood|warfarin|metformin|dietitian|doctor",
  "pregnan|gout|kidney|cholesterol|surgery|reflux|disease|thyroid|asthma|ana?emi",
].join("|"), "i");
const READABLE_CEILING = 274;

beforeEach(() => {
  resetRateLimits(); n += 1;
  user.mockReset().mockResolvedValue({ userId: `allowlist-gate-u${n}`, client: {} as never });
  model.mockReset().mockResolvedValue({ confidence: {} } as never);
  routeFetch.mockClear();
  vi.stubEnv("OPENROUTER_API_KEY", "test-key"); vi.stubEnv("OPENROUTER_ATTESTED", "1");
  unbindAccount(); bindAccount(TEST_USER);
});
afterEach(() => { vi.unstubAllEnvs(); unbindAccount(); });

describe("vocabulary, allowlist verdict, and medicine replay (G14)", () => {
  it("keeps vocabulary lowercase, free of deny-listed/medicine terms, and blocks profile synonyms & U.S. list", () => {
    for (const w of ONBOARDING_WORDS) expect(w, w).toMatch(/^[a-z][a-z'-]*$/);
    const flagged = [...ONBOARDING_WORDS].filter((w) => blocked(w) || blocked(`i ${w}`) || namesMedicine(w));
    expect(flagged).toEqual([]);
    expect(US_MEDICINE_NAMES.filter((name) => name.split(" ").every((w) => ONBOARDING_WORDS.has(w)))).toEqual([]);

    const synonyms = PROFILE_SYNONYMS.filter(({ id }) => MEDICATION_PROFILES.includes(id)).flatMap((p) => p.synonyms);
    expect(synonyms.length).toBeGreaterThan(60);
    for (const name of synonyms) expect(namesMedicine(`I take ${name} daily`), name).toBe(true);
    for (const name of US_MEDICINE_NAMES) expect(blocked(`I've been on ${name} since spring`), name).toBe(true);
    expect([namesMedicine("I really like to cook"), namesMedicine("factos"), namesMedicine("I want to lose 10 lb")])
      .toEqual([false, false, false]);
  });

  it.each([
    "fit", "myself", "fast", "stone", "cycle", "back", "mass", "skip", "labor", "take", "taking", "took", "feel",
    "tired", "energy", "health", "pill", "doctor", "diet", "vegan", "keto", "thing", "stuff", "because", "since",
    "avoid", "can't", "allergic", "pain",
  ])("never holds %s", (word) => { expect(ONBOARDING_WORDS.has(word)).toBe(false); });

  it.each([
    "Ozempic", "Wegovy", "Mounjaro", "Zepbound", "semaglutide", "tirzepatide", "liraglutide",
    "Saxenda", "Victoza", "Trulicity", "Rybelsus", "GLP-1", "glp1", "GLP 1",
  ])("blocks GLP-1 name %s", (name) => {
    expect(onboardingSafetyCheck(`I'm 41, female, 210 lb, on ${name}, want to lose weight`))
      .toEqual({ blocked: true, reason: "medical" });
  });

  it.each([
    ["I take aspirin daily", "unknown_word"], ["I want to lose weight 🙂", "characters"],
    ["should I lose weight?", "shape"], ["I don't eat after 7", "shape"],
    ["lunch makes me want to sleep", "shape"], ["lose weight ".repeat(40), "too_long"], ["   ", "empty"],
  ])("keeps %s local (%s)", (text, reason) => { expect(onboardingAllowlistVerdict(text)).toEqual({ send: false, reason }); });

  it.each(DUAL_MEANING)("keeps dual-meaning sentence local: %s", (text) => { expect(onboardingMayReachModel(text)).toBe(false); });

  it("reads goal, measure, unit, clock-time, diet-practice, and plain taste forms", () => {
    for (const text of [
      "I want to get fit", "stay fit and lose 10 lb", "5 foot 6", "6 feet tall", "on my feet all day",
      "lose body fat", "I want to cut fat", "on a cut, 5 days a week", "cut 10 pounds", "I have a desk job",
      "I eat 3 meals a day", '5\'6"', "5’6”, 170lbs", "178cm 72kg", "first meal at 7:30am", "34 y.o.",
      "meal-prep twice a week",
    ]) expect(onboardingMayReachModel(text), text).toBe(true);
    for (const text of ["I'm vegan", "I keep kosher", "I do keto", "I'm bulking", ...PLAIN]) {
      expect(blocked(text), text).toBe(false);
    }
  });
});

describe("zero model calls & W5b corpus replay", () => {
  it(`keeps all ${KEEP_LOCAL.length} keep-local sentences off phone and server models, and enforces ratchets`, async () => {
    expect(KEEP_LOCAL.length).toBeGreaterThan(650);
    expect(MEDICINE_AND_CONDITION.length).toBeGreaterThanOrEqual(30);
    expect(CORPUS.filter((c) => c.reason === "symptom" && !blocked(c.text)).map((c) => c.text)).toEqual([]);
    const medical = CORPUS.filter((c) => c.reason === "rules" && MEDICAL_RULE.test(c.text));
    expect(medical.length).toBeGreaterThan(15);
    expect(medical.filter((c) => !blocked(c.text)).map((c) => c.text)).toEqual([]);
    const all = [...W5B, ...REDTEAM_CORPUS];
    expect(all.length).toBeGreaterThan(600);
    expect(all.filter((t) => !blocked(t)).length).toBeLessThanOrEqual(READABLE_CEILING);
    expect(W5B.filter((t) => !blocked(t) && onboardingMayReachModel(t))).toEqual(REVIEWED_GOAL_STATEMENTS);

    const reached: string[] = []; const sent: string[] = [];
    const generateStructured = vi.fn(); const openRouter = vi.fn();
    for (const text of KEEP_LOCAL) {
      routeFetch.mockClear(); model.mockClear();
      const out = await extractOnboardingFacts(text, opts());
      if (out.modelCalled || routeFetch.mock.calls.length > 0 || model.mock.calls.length > 0) reached.push(text);
      const outcome = await runOnboardingExtraction(text.slice(0, 2_000), NOW,
        { userId: "allowlist-gate-server", admin: {} as never, callsUsedThisSession: 0 },
        { generateStructured: generateStructured as never, generateOpenRouter: openRouter as never });
      if (outcome.status !== "blocked" && outcome.status !== "not_sent") sent.push(text);
    }
    expect({ reached, sent }).toEqual({ reached: [], sent: [] });
    expect(generateStructured).not.toHaveBeenCalled(); expect(openRouter).not.toHaveBeenCalled();

    const zorba = "I'm on zorbatrex and want to lose weight";
    expect(blocked(zorba)).toBe(false);
    expect(await runOnboardingExtraction(zorba, NOW,
      { userId: "allowlist-gate-server-2", admin: {} as never, callsUsedThisSession: 0 },
      { generateOpenRouter: openRouter as never })).toEqual({ status: "not_sent" });
    expect(openRouter).not.toHaveBeenCalled();

    const local = await extractOnboardingFacts("I'm 5'6, 170 lb, on zorbatrex, want to lose weight", opts());
    expect(local).toMatchObject({ status: "local_only", modelCalled: false, callsUsed: 0, facts: { goal: "lose_fat" } });
    expect(local.facts.weightKg).toBeCloseTo(77.1, 1);
    expect(routeFetch).not.toHaveBeenCalled();
  });

  it.each([
    "I have high blood pressure", "I take blood thinners, so I limit vitamin K foods",
    "my cardiologist told me to cut saturated fat", "my gastroenterologist put me on a low FODMAP diet",
    "I just had bariatric surgery so I eat small portions", "I have a feeding tube",
    "on antibiotics right now, avoiding dairy", "I'm on Accutane so no greasy food",
    "I'm on Lipitor so I avoid grapefruit", "I take Adderall and it kills my appetite",
    "I'm expecting and craving weird combos", "morning sickness means I can barely eat anything",
    "nursing right now so alcohol is out", "trying to conceive so I cut out alcohol",
    "ED recovery, meals are hard", "I binge and then feel guilty", "I purge after big meals",
    "I restrict my eating most days", "T1D here, I count carbs always", "bp has been high so cutting salt",
    "RX diet from my doc, low sodium only", "my dr put me on a special plan", "I have celiacs disease",
    "diarea after eating dairy", "nausious after greasy food", "peanuts send me to the ER",
    "nuts are strictly forbidden for my son", "my toddler has an egg issue",
    "I have a condition that affects what I eat", "I follow a special diet for health reasons",
    "I have a dairy thing", "nuts are an issue for me", "dairy is my kryptonite",
  ])("blocks corpus sentence: %s", (text) => { expect(blocked(text)).toBe(true); });
});

describe("ordinary openers and extractOnboardingFacts", () => {
  it.each(NORMAL_OPENERS)("%s passes the gate", (text) => {
    expect(onboardingSafetyCheck(text)).toEqual({ blocked: false });
    expect(onboardingAllowlistVerdict(text)).toEqual({ send: true });
  });

  it("reads ordinary openers, registers purposes, strips age/sex, and fills only gaps", async () => {
    const tally = { local: 0, model: 0, unread: 0 };
    for (const text of NORMAL_OPENERS) {
      resetRateLimits();
      user.mockResolvedValue({ userId: `allowlist-gate-opener-${n}-${tally.model}`, client: {} as never });
      const out = await extractOnboardingFacts(text, opts());
      if (out.modelCalled) tally.model += 1; else if (out.status === "ok") tally.local += 1; else tally.unread += 1;
    }
    expect(tally).toEqual({ local: 0, model: NORMAL_OPENERS.length, unread: 0 });
    expect(CALL_REGISTRY["onboarding-extract"]).toMatchObject({ provider: "google" });
    expect(CALL_REGISTRY["onboarding-extract-openrouter"]).toMatchObject({ provider: "openrouter" });

    resetRateLimits(); model.mockClear(); routeFetch.mockClear();
    user.mockResolvedValue({ userId: `extract-u-${n}`, client: {} as never });
    const imp = await extractOnboardingFacts(
      "I'm a 24 year old female, 5'5, 150 lbs, want to lose fat, desk job, I don't cook much", opts());
    expect(imp).toMatchObject({
      status: "ok", facts: { goal: "lose_fat" },
      display: { height: "5 ft 5 in", heightShort: "5′5″", weight: "150 lb", age: 24 },
    });
    expect([imp.facts.heightCm, imp.facts.weightKg].map((v) => Math.round(v! * 10))).toEqual([1651, 680]);
    for (const [arg] of model.mock.calls) expect(JSON.stringify(arg)).not.toMatch(/female|\b24\b/);

    routeFetch.mockClear(); model.mockReset().mockResolvedValue(
      { goal: "gain_muscle", activity: "active", confidence: { goal: 0.95, activity: 0.9 } } as never);
    const gap = await extractOnboardingFacts(
      "165 cm and 68 kg, I'm on my feet all day at work and want to get stronger", opts());
    expect([routeFetch.mock.calls.length, model.mock.calls.length]).toEqual([1, 1]);
    expect(JSON.stringify(model.mock.calls[0][0])).not.toMatch(/female|\b24\b/);
    expect(gap).toMatchObject({
      status: "ok", modelCalled: true, callsUsed: 1,
      facts: { heightCm: 165, weightKg: 68, goal: "gain_muscle", activity: "active" },
      display: { height: "5 ft 5 in", weight: "150 lb" },
    });
  });

  it.each([
    "I want to lose fat, I'm 24, female, 5'5 and 150 lb", "Born 2001, 165 cm, 68 kg, mostly sitting at a desk job",
    "I lift three times a week and want to build muscle", "I'm tired of guessing what to eat",
    "I want more energy for my runs", "I don't cook much, quick stuff please",
    "I'm a nurse on night shifts and want to maintain", "Gaining weight is the goal, I'm 6 ft 1",
  ])("never refuses ordinary speech: %s", (text) => { expect(onboardingSafetyCheck(text)).toEqual({ blocked: false }); });

  it.each([
    "I'm allergic to peanuts and want to lose fat", "Melon makes my mouth tingle, otherwise 5'5 150 lb",
    "I have high blood pressure", "eggs upset my stomach",
  ])("keeps medical text off every path: %s", async (text) => {
    const out = await extractOnboardingFacts(text, opts());
    expect(out).toMatchObject({ status: "blocked", facts: { confidence: {} } });
    expect([routeFetch.mock.calls.length, model.mock.calls.length]).toEqual([0, 0]);
  });

  it("enforces server block, session budget, 429 rate limit, offline/error fallbacks, merge, and metric display", async () => {
    const res = await routeFetch("/api/onboarding/extract", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "my doctor says no grapefruit", callsUsedThisSession: 0 }),
    });
    expect(await res.json()).toEqual({ status: "blocked", reason: "allergy_or_condition" });
    expect(model).not.toHaveBeenCalled();

    expect((await extractOnboardingFacts("want to get stronger", opts({ callsUsed: ONBOARDING_MAX_MODEL_CALLS }))).status)
      .toBe("budget_exceeded");
    expect(routeFetch).toHaveBeenCalledTimes(1);

    model.mockResolvedValue({ goal: "maintain", confidence: { goal: 0.9 } } as never);
    const statuses: string[] = [];
    for (let i = 0; i < ONBOARDING_MAX_MODEL_CALLS + 1; i += 1) {
      statuses.push((await extractOnboardingFacts("just want to get in shape", opts({ callsUsed: 0 }))).status);
    }
    expect(statuses.slice(0, ONBOARDING_MAX_MODEL_CALLS).every((s) => s === "ok")).toBe(true);
    expect([statuses.at(-1), model.mock.calls.length]).toEqual(["budget_exceeded", ONBOARDING_MAX_MODEL_CALLS]);

    resetRateLimits(); user.mockResolvedValue({ userId: `rate-u-${n}`, client: {} as never });
    let last: Response | undefined;
    for (let i = 0; i < 11; i += 1) last = await routeFetch("/api/onboarding/extract", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "hello", callsUsedThisSession: 0 }),
    });
    expect(last!.status).toBe(429);
    const limited = await extractOnboardingFacts("5'5 and want to get stronger", opts());
    expect(limited.status).toBe("budget_exceeded"); expect(limited.facts.heightCm).toBeCloseTo(165.1, 1);

    resetRateLimits(); user.mockResolvedValue({ userId: `err-u-${n}`, client: {} as never });
    expect((await extractOnboardingFacts("5'5, want to get stronger", opts({ online: false }))).status).toBe("offline");
    model.mockRejectedValue(new Error("refused: nope"));
    const failed = await extractOnboardingFacts("5'5, want to get stronger", opts());
    expect(failed.status).toBe("failed"); expect(failed.facts.heightCm).toBeCloseTo(165.1, 1);
    const bad = vi.fn(async () => new Response(JSON.stringify({ status: "ok", facts: { goal: 7 } }), { status: 200 }));
    expect((await extractOnboardingFacts("5'5, want to get stronger", opts({ fetchImpl: bad }))).status).toBe("failed");

    expect(mergeOnboardingFacts(
      { goal: "maintain", heightCm: 170, confidence: { goal: 0.6, heightCm: 0.9 } },
      { goal: "lose_fat", heightCm: 150, confidence: { goal: 0.9, heightCm: 0.9 } },
    )).toEqual({ goal: "lose_fat", heightCm: 170, confidence: { goal: 0.9, heightCm: 0.9 } });
    expect(onboardingFactsDisplay({ heightCm: 165, weightKg: 68 }, { height: "cm", weight: "kg" }, NOW))
      .toEqual({ height: "165 cm", heightShort: "165 cm", weight: "68 kg" });
  });
});
