/** Route tests for POST /api/profile/prefs (dietary flags + W5b taste chips and safety boundary). */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claimJevCall } from "@/lib/ai/request-budget";
import { HttpError } from "@/lib/server/auth";
import { resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { ACCEPTANCE_LOCAL, HEALTH_CORPUS, PLAIN, REDTEAM_CORPUS } from "@/tests/fixtures/taste-safety-corpus";
import { expectJson, jsonReq } from "./_helpers";

const { systemOneMock } = vi.hoisted(() => ({ systemOneMock: vi.fn() }));
vi.mock("@/lib/ai/typesafe", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/typesafe")>()),
  systemOne: (p: { state: unknown; questions: unknown; purpose: string }, o?: object) =>
    systemOneMock(p.state, p.questions, { ...o, purpose: p.purpose }),
}));
vi.mock("@/lib/server/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn(),
}));
const { requireUser } = await import("@/lib/server/auth");
const { COOKING_EFFORT_CHOICES, COOKING_EFFORT_SUGGESTION_THRESHOLD, POST, PREF_QUESTIONS } =
  await import("@/app/api/profile/prefs/route");
type Recorded = { cases: { text: string; request: { state: unknown; questions: unknown };
  response: { answers: Record<string, { noul: number }> } }[] };
const RECORDED = JSON.parse(readFileSync("tests/fixtures/taste-jev-recorded.json", "utf8")) as Recorded;
const fromSpy = vi.fn(() => { throw new Error("the taste route must not touch the database"); });
const post = (body: unknown) => POST(jsonReq("/api/profile/prefs", body));
const postFresh = (body: unknown) => { resetRateLimits(); return post(body); };
const st = async (body: unknown) => (await post(body)).status;
const FLAGS = ["vegetarian", "vegan", "pescatarian", "no_pork", "no_beef", "no_shellfish",
  "no_eggs", "no_soy", "no_peanuts", "low_fodmap", "halal", "kosher", "mentions_specific_foods"];
const answers = (vals: Partial<Record<string, number>>, effort: keyof typeof COOKING_EFFORT_CHOICES = "unstated", conf = 0.99) => ({
  ...Object.fromEntries(FLAGS.map((k) => [k, { type: "noul", noul: vals[k] ?? 0.01 }])),
  cooking_effort: { type: "choice", choice: effort, confidence: conf,
    probabilities: Object.fromEntries(Object.keys(COOKING_EFFORT_CHOICES).map((k) => [k, k === effort ? conf : 0])) },
});

beforeEach(() => {
  resetRateLimits();
  systemOneMock.mockReset();
  fromSpy.mockClear();
  vi.mocked(requireUser).mockResolvedValue({ userId: "u1", client: { from: fromSpy } as never });
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("POST /api/profile/prefs — dietary text and taste boundary", () => {
  it("handles dietary Jev probabilities, local rules, Jev down, auth/size, peanuts, and effort threshold", async () => {
    systemOneMock.mockResolvedValueOnce(answers({ vegetarian: 0.98, no_shellfish: 0.97, vegan: 0.08, mentions_specific_foods: 0.91 }));
    const res = await post({ text: "I love Italian food" });
    const body = await res.json();
    expect([res.status, body.jev, body.mentionsFoods, body.route, body.flags.vegetarian >= 0.8,
      body.flags.no_shellfish >= 0.8, body.flags.vegan < 0.8, systemOneMock.mock.calls[0]])
      .toEqual([200, true, 0.91, "send", true, true, true,
        [{ text: "I love Italian food" }, expect.any(Object), { userId: "u1", purpose: "profile-prefs" }]]);
    systemOneMock.mockClear();
    await expectJson(await post({ text: "I'm vegetarian and can't do shellfish" }), 200, {
      flags: {}, cookingEffortSuggestion: null, mentionsFoods: 0, jev: false, route: "local", reason: "rules", offer: "rule_editor",
    });
    systemOneMock.mockResolvedValueOnce(null);
    expect(systemOneMock).not.toHaveBeenCalled();
    await expectJson(await post({ text: "I love salmon" }), 200, {
      flags: {}, cookingEffortSuggestion: null, mentionsFoods: 0, jev: false, route: "send",
    });
    vi.mocked(requireUser).mockRejectedValueOnce(new HttpError(401, "unauthorized", "Sign in."));
    expect(await st({ text: "Vegetarian" })).toBe(401);
    systemOneMock.mockClear();
    expect([await st({ text: "x".repeat(2_100) }), systemOneMock.mock.calls.length]).toEqual([413, 0]);
    const q = JSON.stringify(PREF_QUESTIONS.no_peanuts).toLowerCase();
    expect([q.includes("peanuts"), q.includes("nuts or peanuts"), /\bnuts are excluded/.test(q), PREF_QUESTIONS.cooking_effort,
      Object.keys(PREF_QUESTIONS.cooking_effort.criteria), PREF_QUESTIONS.cooking_effort.instructions.includes("Never infer")])
      .toEqual([true, false, false, expect.objectContaining({ type: "choice", criteria: COOKING_EFFORT_CHOICES }),
        ["none", "minimal", "full", "unstated"], true]);
    for (const [effort, conf, expected] of [["minimal", COOKING_EFFORT_SUGGESTION_THRESHOLD, "minimal"],
      ["full", COOKING_EFFORT_SUGGESTION_THRESHOLD - 0.01, null], ["unstated", 1, null]] as const) {
      systemOneMock.mockResolvedValueOnce(answers({}, effort, conf));
      expect(await (await post({ text: "I enjoy cooking" })).json()).toMatchObject({ cookingEffortSuggestion: expected });
    }
  });

  it("maps recorded Jev taste answers, keeps corpus local for both shapes, and sends PLAIN", async () => {
    vi.stubEnv("TASTE_CHIPS_ENABLED", "1");
    const expected: Record<string, { list: "likes" | "dislikes" | "cuisines"; key: string }> = {
      "I can't stand mushy textures": { list: "dislikes", key: "t:soft" },
      "I grew up on Tex-Mex": { list: "cuisines", key: "latin_american" },
      "I love salmon": { list: "likes", key: "f:salmon" },
    };
    expect(RECORDED.cases.map((c) => c.text).sort()).toEqual(Object.keys(expected).sort());
    for (const rec of RECORDED.cases) {
      systemOneMock.mockReset().mockResolvedValue(rec.response.answers);
      const res = await post({ taste: rec.text });
      const body = await res.json();
      expect([res.status, systemOneMock.mock.calls[0], body.route, body.jev]).toEqual([200,
        [rec.request.state, rec.request.questions, { userId: "u1", purpose: "profile-taste" }], "send", true]);
      const { list, key } = expected[rec.text];
      expect([rec.text, body[list].find((c: { key: string }) => c.key === key)?.p >= 0.8]).toEqual([rec.text, true]);
      for (const name of ["likes", "dislikes", "cuisines"] as const) {
        for (const c of body[name]) expect(c.p).toBeGreaterThanOrEqual(0.8);
      }
    }
    systemOneMock.mockReset();
    for (const c of [...ACCEPTANCE_LOCAL, ...HEALTH_CORPUS]) {
      await expectJson(await postFresh({ taste: c.text }), 200, {
        route: "local", reason: c.reason, offer: c.reason === "unsure" ? "plain_prefs" : "rule_editor",
      });
    }
    for (const t of REDTEAM_CORPUS) expect([t, (await (await postFresh({ taste: t })).json()).route]).toEqual([t, "local"]);
    for (const t of [...ACCEPTANCE_LOCAL, ...HEALTH_CORPUS].map((c) => c.text).concat(REDTEAM_CORPUS)) {
      const b = await (await postFresh({ text: t })).json();
      expect([t, b.route, b.jev]).toEqual([t, "local", false]);
    }
    expect(systemOneMock).not.toHaveBeenCalled();
    systemOneMock.mockResolvedValue(null);
    for (const t of PLAIN) await postFresh({ taste: t });
    expect(systemOneMock.mock.calls.map(([s]) => (s as { text: string }).text)).toEqual(PLAIN);
  });

  it("writes nothing, degrades on Jev down, and enforces flag, shape, limiter, budget, and 429", async () => {
    vi.stubEnv("TASTE_CHIPS_ENABLED", "1");
    systemOneMock.mockResolvedValueOnce(RECORDED.cases[0].response.answers);
    await post({ taste: "I love salmon" });
    await post({ taste: "I'm allergic to peanuts" });
    expect(fromSpy).not.toHaveBeenCalled();
    systemOneMock.mockResolvedValueOnce(null);
    await expectJson(await post({ taste: "I love salmon" }), 200,
      { route: "send", jev: false, likes: [], dislikes: [], cuisines: [] });
    vi.stubEnv("TASTE_CHIPS_ENABLED", "");
    expect(await st({ taste: "I love salmon" })).toBe(404);
    vi.stubEnv("TASTE_CHIPS_ENABLED", "1");
    for (const bad of [{ text: "x", taste: "y" }, { taste: "I love salmon", profile: {} }, { taste: 7 }]) {
      expect(await st(bad)).toBe(400);
    }
    systemOneMock.mockClear();
    setRateLimitStore({ hit: async () => { throw new Error("rate_limit_hit failed"); } });
    try { expect([await st({ taste: "I love salmon" }), systemOneMock.mock.calls.length]).toEqual([503, 0]); }
    finally { setRateLimitStore(null); }
    const claims: boolean[] = [];
    systemOneMock.mockImplementation(async () => {
      for (const k of ["a", "b", "c", "d"]) claims.push(claimJevCall("profile-taste", k));
      return null;
    });
    await post({ taste: "I love salmon" });
    expect(claims).toEqual([true, true, true, false]);
    resetRateLimits();
    systemOneMock.mockResolvedValue(null);
    for (let i = 0; i < 30; i += 1) expect(await st({ taste: "I love salmon" })).toBe(200);
    const calls = systemOneMock.mock.calls.length;
    expect([await st({ taste: "I love salmon" }), systemOneMock.mock.calls.length]).toEqual([429, calls]);
  });
});
