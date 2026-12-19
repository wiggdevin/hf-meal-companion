/** TypeSafe SystemOne (Jev) adapter, spend/budget/circuit guards, error redaction (W068), and health gate (OD12). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { adminClientMock } = vi.hoisted(() => ({ adminClientMock: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/admin", () => ({ adminClient: adminClientMock }));
import {
  facetPayload, intentPayload, jevCarriesHealth, occasionEvalPayload, prefsPayload, rolePayload, suggestPayload, tastePayload,
  verifyPayload,
} from "@/lib/ai/payloads";
import { withJevBudget } from "@/lib/ai/request-budget";
import { systemOne } from "@/lib/ai/typesafe";
import { VERIFY_QUESTIONS } from "@/lib/coach/verify-question";
import { jevBody, jsonRes, type Row } from "./_helpers";
import { spendAdmin, spendAdminByUser, withSpendRpc } from "./spend-admin";

const verify = (reply: string) => verifyPayload({ reply, actions: [], toolNames: [] });
const intent = (message: string) => intentPayload({ message, now: "2026-10-17T08:00:00Z", numbers: [] });
const J = (state: unknown, label = "coach-verify") => label === "food_facets"
  ? facetPayload({ foods: [{ food: { name: JSON.stringify(state) }, facets: ["contains_gluten"] }] })
  : verify(JSON.stringify(state));
const suggest = (wish: string | null) => suggestPayload({ slot: { id: "m1", label: "Meal 1" }, wish,
  candidates: [{ index: 0, foods: [{ name: "Oats", grams: 60 }], macros: { kcal: 230, protein: 8, carbs: 40, fat: 4 } }] }, "meal");
const answerAll = (init?: RequestInit) => jevBody(Object.fromEntries(
  Object.keys(JSON.parse(String(init?.body)).questions as Row).map((k) => [k, { type: "noul", noul: 0.99 }])));
const call = (p: unknown, opts: Row = { userId: "user-1" }) => systemOne(p as never, opts as never);
const capRows = (spend: number[] = []) => {
  const rows: Row[] = [];
  adminClientMock.mockReturnValue(spendAdmin(spend, rows));
  return rows;
};
const hello = () => J({ message: "hello" }, "test");
const hi = () => J({ message: "hello" });
const fMock = () => vi.mocked(fetch);
const stubRes = (body: unknown, status = 200) => fMock().mockResolvedValueOnce(jsonRes(body, status));
const clr = (warn: ReturnType<typeof vi.spyOn>) => { warn.mockClear(); fMock().mockReset(); };

describe("TypeSafe SystemOne adapter", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.stubEnv("TYPESAFE_API_KEY", "test-typesafe-key");
    vi.stubGlobal("fetch", vi.fn());
    adminClientMock.mockReset().mockReturnValue(spendAdmin([]));
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); warn.mockRestore(); });

  it("posts payload state and questions verbatim with bearer credential", async () => {
    stubRes(jevBody());
    await expect(call(verify("Logged your lunch."))).resolves.toEqual(jevBody().answers);
    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe("https://api.typesafe.ai/v1/systemone");
    expect(init).toMatchObject({ method: "POST",
      headers: { authorization: "Bearer test-typesafe-key", "content-type": "application/json" } });
    expect(JSON.parse(String(init?.body))).toEqual({
      state: { reply: "Logged your lunch.", actions: [], tools_ran: { access: "read_only", names: [] } },
      model: "jev-latest", questions: VERIFY_QUESTIONS,
    });
  });
  it("handles deadline timeouts, 429 retry, noRetry, and double 529", async () => {
    vi.useFakeTimers();
    vi.mocked(fetch).mockImplementationOnce(() => new Promise(() => undefined));
    const timed = call(hello(), { userId: "user-1", deadlineMs: 25 });
    await vi.advanceTimersByTimeAsync(25);
    expect([await timed, fMock().mock.calls.length]).toEqual([null, 1]);
    expect(warn).toHaveBeenCalledWith("[typesafe] request timed out");
    clr(warn);
    stubRes({ error: "rate limited" }, 429);
    stubRes(jevBody());
    const retried = call(hello());
    await vi.advanceTimersByTimeAsync(400);
    expect([await retried, fMock().mock.calls.length]).toEqual([jevBody().answers, 2]);
    clr(warn);
    stubRes({ error: "rate limited" }, 429);
    stubRes(jevBody());
    const noRet = call(hello(), { userId: "user-1", noRetry: true });
    await vi.advanceTimersByTimeAsync(400);
    expect([await noRet, fMock().mock.calls.length]).toEqual([null, 1]);
    clr(warn);
    fMock().mockImplementation(async () => jsonRes({ error: "overloaded" }, 529));
    const over = call(hello());
    await vi.advanceTimersByTimeAsync(400);
    expect([await over, fMock().mock.calls.length]).toEqual([null, 2]);
    expect(warn).toHaveBeenCalledWith("[typesafe] HTTP 529");
  });
  it("warns status-only on HTTP errors and rejects malformed noul/score shapes", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response("x".repeat(220), { status: 400 }));
    await expect(call(J({ message: "hello" }, "test"))).resolves.toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith("[typesafe] HTTP 400");
    expect(String(warn.mock.calls[0][0])).not.toContain("test-typesafe-key");
    warn.mockClear();
    stubRes(jevBody({ claims_unlisted_action: { type: "noul", noul: 4 } }));
    await expect(call(J({ message: "hello" }, "test"))).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith("[typesafe] malformed answer");
    const payload = suggestPayload({ slot: { id: "m2", label: "Lunch" }, wish: "",
      candidates: [{ index: 0, foods: [{ name: "egg", grams: 100 }],
        macros: { kcal: 150, protein: 12, carbs: 1, fat: 10 } }] } as never, "meal");
    const legend = Object.fromEntries(
      (Object.values(payload.questions)[0] as unknown as { criteria: string[] }).criteria.map((l, i) => [String(i), l]));
    const sc = (v: number) => jevBody({ plausible_0: { type: "score", score: v, legend,
      probabilities: { 0: 0, 1: 0, 2: 1 }, confidence: 0.9 } });
    for (const v of [3, -1, 1.6]) stubRes(sc(v));
    expect([await call(payload), await call(payload), (await call(payload)) !== null]).toEqual([null, null, true]);
  });
  it("refuses missing key, forged payloads, daily cap per user, and unavailable adminClient", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "");
    await expect(call(J({ message: "hello" }, "test"))).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith("[typesafe] TYPESAFE_API_KEY is not configured");
    vi.stubEnv("TYPESAFE_API_KEY", "test-typesafe-key");
    warn.mockClear();
    await expect(call({ purpose: "coach-verify", state: { message: "hello" }, questions: VERIFY_QUESTIONS })).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith("[typesafe] refused: the payload was not made by this purpose's payload builder");
    warn.mockClear();
    vi.stubEnv("AI_DAILY_SPEND_CAP_USD", "0.50");
    capRows([0.4, 0.1]);
    expect([await call(hi()), await call(hi())]).toEqual([null, null]);
    expect([warn.mock.calls.length, warn.mock.calls[0][0]]).toEqual([1, "[typesafe] skipped: daily cap"]);
    const queried: string[] = [];
    adminClientMock.mockReturnValue(spendAdminByUser({ "user-a": [0.4, 0.1], "user-b": [] }, queried));
    fMock().mockResolvedValue(jsonRes(jevBody()));
    expect([await call(hi(), { userId: "user-a" }), await call(hi(), { userId: "user-b" })]).toEqual([null, jevBody().answers]);
    expect([queried, fMock().mock.calls.length]).toEqual([["user-a", "user-b"], 1]);
    vi.stubEnv("AI_DAILY_SPEND_CAP_USD", "");
    const error = new Error("database unavailable"), ce = vi.spyOn(console, "error").mockImplementation(() => undefined);
    adminClientMock.mockReset().mockImplementation(() => { throw error; });
    fMock().mockClear();
    await expect(call(hi())).resolves.toBeNull();
    expect([adminClientMock.mock.calls.length, fMock().mock.calls.length]).toEqual([1, 0]);
    expect(ce).toHaveBeenCalledWith("ai spend ledger unavailable; skipping the Jev call (fail closed)", { error });
    ce.mockRestore();
  });
  it("warns once without userId and enforces 3-call request budget (retries, dedup, facet exempt)", async () => {
    fMock().mockImplementation(async () => jsonRes(jevBody()));
    expect([await call(hi(), {}), await call(hi(), {})]).toEqual([jevBody().answers, jevBody().answers]);
    expect([adminClientMock.mock.calls.length, fMock().mock.calls.length, warn.mock.calls.length]).toEqual([0, 2, 1]);
    expect(warn).toHaveBeenCalledWith("[typesafe] systemOne without userId: daily cap not enforced");
    clr(warn);
    fMock().mockImplementation(async () => jsonRes(jevBody()));
    const r4 = await withJevBudget(() => Promise.all([1, 2, 3, 4].map((n) => call(J({ call: n })))));
    expect([r4, fMock().mock.calls.length, warn.mock.calls[0][0]])
      .toEqual([[jevBody().answers, jevBody().answers, jevBody().answers, null], 3, "[typesafe] skipped: request budget"]);
    vi.useFakeTimers();
    clr(warn);
    stubRes({ error: "rate limited" }, 429);
    fMock().mockImplementation(async () => jsonRes(jevBody()));
    const pRetry = withJevBudget(async () => {
      const first = call(J({ call: 1 }, "intent"));
      await vi.advanceTimersByTimeAsync(400);
      return [await first, await call(J({ call: 2 })), await call(J({ call: 3 })), await call(J({ call: 4 }))];
    });
    expect([await pRetry, fMock().mock.calls.length]).toEqual([[jevBody().answers, jevBody().answers, jevBody().answers, null], 4]);
    vi.useRealTimers();
    clr(warn);
    fMock().mockImplementation(async () => jsonRes(jevBody()));
    const dedup = await withJevBudget(async () => [await call(J({ call: "same" })), await call(J({ call: "same" })),
      await call(J({ call: "d1" })), await call(J({ call: "d2" })), await call(J({ call: "d3" }))]);
    expect([dedup.slice(0, 4).every(Boolean), dedup[4], fMock().mock.calls.length]).toEqual([true, null, 4]);
    clr(warn);
    fMock().mockImplementation(async (_u, init) => jsonRes(answerAll(init)));
    const ex = await withJevBudget(async () => [await call(J({ call: 1 })), await call(J({ call: 2 })), await call(J({ call: 3 })),
      await call(J({ warm: 1 }, "food_facets")), await call(J({ warm: 2 }, "food_facets")), await call(J({ call: 4 }))]);
    expect([ex.slice(0, 5).every(Boolean), ex[5], fMock().mock.calls.length]).toEqual([true, null, 5]);
  });
  it("writes ok/failed ledger rows, survives insert failures, and skips when circuit is open", async () => {
    const okRows = capRows();
    stubRes(jevBody());
    expect([await call(hi()), okRows.length, okRows[0]]).toEqual([jevBody().answers, 1, expect.objectContaining({
      user_id: "user-1", purpose: "coach-verify", provider: "typesafe", model_id: "jev-1.13.0",
      input_tokens: 421, output_tokens: 76, cost_estimate: 421 * 0.042 / 1_000_000, status: "ok", error: null })]);
    const ce = vi.spyOn(console, "error").mockImplementation(() => undefined), base = spendAdmin([]);
    adminClientMock.mockReturnValue(withSpendRpc({ from: (t: string) => ({
      ...base.from(t), insert: async () => { throw new Error("database unavailable"); },
    }) }));
    stubRes(jevBody());
    await expect(call(hi())).resolves.toEqual(jevBody().answers);
    expect(warn).not.toHaveBeenCalled();
    expect(ce).toHaveBeenCalledWith("ai_calls insert failed", expect.objectContaining({ user_id: "user-1", provider: "typesafe" }));
    ce.mockRestore();
    const failRows = capRows();
    fMock().mockResolvedValueOnce(new Response("bad request", { status: 400 }));
    await expect(call(hi())).resolves.toBeNull();
    expect(failRows[0]).toMatchObject({ provider: "typesafe", model_id: "jev-latest",
      status: "provider_error", error: "HTTP 400", cost_estimate: 0 });
    const openCircuit = { eq: () => openCircuit, neq: () => openCircuit, in: () => openCircuit,
      gte: async () => ({ data: Array.from({ length: 5 }, () => ({ created_at: "now" })), error: null }) };
    adminClientMock.mockReturnValue({ from: (t: string) => ({
      ...base.from(t), select: (c: string) => (c === "created_at, error" ? openCircuit : base.from(t).select(c)),
    }) });
    fMock().mockClear();
    await expect(call(hi())).resolves.toBeNull();
    expect([fMock().mock.calls.length, warn.mock.calls.at(-1)?.[0]]).toEqual([0, expect.stringMatching(/circuit open for typesafe/)]);
  });
  it("redacts D1 user-content errors while preserving D0 eval detail (W5b / W068)", async () => {
    const secret = "I love salmon";
    for (const make of [() => tastePayload({ text: secret, families: ["salmon"] }), () => prefsPayload({ text: secret }),
      () => verify(secret)]) {
      const rows = capRows();
      fMock().mockResolvedValueOnce(new Response(`bad request: you sent "${secret}"`, { status: 400 }));
      await expect(call(make())).resolves.toBeNull();
      expect(rows[0]).toMatchObject({ status: "provider_error", error: "HTTP 400" });
    }
    const logged = JSON.stringify(warn.mock.calls);
    expect([logged.includes(secret), logged.includes("HTTP 400")]).toEqual([false, true]);
    const d0Rows = capRows();
    fMock().mockResolvedValueOnce(new Response("bad request", { status: 400 }));
    await call(occasionEvalPayload({ items: [{ id: "congee", food: { name: "Congee" } }] }));
    expect(d0Rows[0]).toMatchObject({ error: "HTTP 400: bad request" });
  });
  it("classifies health-bearing payloads and enforces JEV_HEALTH_GATE (OD12)", async () => {
    expect([
      jevCarriesHealth(verify("Logged your lunch.")), jevCarriesHealth(intent("i love spicy food")),
      jevCarriesHealth(intent("my doctor says no salt for my kidneys")),
      jevCarriesHealth(prefsPayload({ text: "i love korean food" })), jevCarriesHealth(prefsPayload({ text: "dairy makes me bloated" })),
      jevCarriesHealth(rolePayload({ food: { name: "Greek yogurt", description: null, prepState: null },
        nutrientBuckets: { protein: "dense", carb: "low", fat: "low" } })),
      jevCarriesHealth({ purpose: "coach-verify", state: {}, questions: {} }),
    ]).toEqual([true, false, true, false, true, false, true]);
    const off = suggest("something low sodium for my blood pressure"), ans = { claims_unlisted_action: { type: "noul", noul: 0.1 } };
    fMock().mockImplementation(async () => jsonRes(jevBody(ans, { input_tokens: 10, output_tokens: 2 })));
    expect([off.state.wish, jevCarriesHealth(off), await withJevBudget(() => call(verify("Logged your lunch."))),
      fMock().mock.calls.length]).toEqual(["something low sodium for my blood pressure", true, ans, 1]);
    vi.stubEnv("JEV_HEALTH_GATE", "1");
    const dropped = suggest("something low sodium for my blood pressure"), kept = suggest("i love spicy food");
    clr(warn);
    expect([dropped.state.wish, jevCarriesHealth(dropped), kept.state.wish, jevCarriesHealth(kept),
      await withJevBudget(() => call(verify("Logged your lunch."))), fMock().mock.calls.length, warn.mock.calls[0][0]])
      .toEqual([null, false, "i love spicy food", false, null, 0, "[typesafe] health-bearing payload: JEV_HEALTH_GATE is on"]);
    stubRes(jevBody({ which_intent: { type: "choice", choice: "other", probabilities: {}, confidence: 0.5 } },
      { input_tokens: 10, output_tokens: 2 }));
    await withJevBudget(() => call(intent("i love spicy food")));
    expect(fMock()).toHaveBeenCalledOnce();
  });
});
