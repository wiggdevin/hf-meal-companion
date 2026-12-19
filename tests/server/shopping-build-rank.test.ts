import { afterEach, describe, expect, it, vi } from "vitest";
import { repeatUuid } from "./_helpers";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({}) }));
import { CALL_REGISTRY } from "@/lib/ai/call-registry";
import { jevCarriesHealth, jevProvenance, shoppingRankPayload } from "@/lib/ai/payloads";
import type { ScoreAnswer } from "@/lib/ai/jev-types";
import { rankShoppingCandidates, reorderOnly, type ShoppingRankPort, type ShoppingRankRequest }
  from "@/lib/server/shopping-build-rank";
afterEach(() => { vi.unstubAllEnvs(); });
const USER = "00000000-0000-4000-8000-000000000001";
const REQUEST: ShoppingRankRequest = { candidates: [
  { id: `food:${repeatUuid("1")}`, name: "Saffron" }, { id: "catalog:42", name: "Eggs" },
  { id: `food:${repeatUuid("2")}`, name: "Spinach" }, { id: "universe:oat", name: "Rolled oats" }] };
const ids = REQUEST.candidates.map((c) => c.id);
const ans = (score: number, confidence = 0.9): ScoreAnswer =>
  ({ type: "score", score, confidence, legend: { 0: "a", 1: "b", 2: "c" }, probabilities: { 0: 0, 1: 0, 2: 1 } });
const [JEV, APP] = [{ ai: true, source: "jev", purpose: "shopping-build-rank" }, { ai: false, source: "app" }];
const payload = (names: string[]) => shoppingRankPayload({ names });
const rank = (port?: ShoppingRankPort) => rankShoppingCandidates(REQUEST, USER, port);

describe("the purpose", () => {
  it("registers D1 Jev builder with positional names and fixed questions only", () => {
    expect(CALL_REGISTRY["shopping-build-rank"])
      .toEqual({ provider: "typesafe", dataClass: "D1", builder: "shoppingRankPayload" });
    const p = payload(REQUEST.candidates.map((c) => c.name));
    expect([jevProvenance(payload(["Eggs"])), Object.keys(p.questions as object)])
      .toEqual(["shopping-build-rank", ["buy_0", "buy_1", "buy_2", "buy_3"]]);
    expect(p.state).toEqual({ foods: [
      { id: "f0", name: "Saffron" }, { id: "f1", name: "Eggs" }, { id: "f2", name: "Spinach" }, { id: "f3", name: "Rolled oats" }] });
  });
  it("strips smuggled fields, enforces 1-30 names, and applies OD12 health gate", () => {
    const smuggled = { names: ["Eggs"], budget: 80, currency: "USD", area: "94110", zip: "94110",
      country: "US", country_code: "US", lat: 37.76, lon: -122.41, sex: "female", birth_year: 1990,
      conditions: ["kidney disease"], ids: ["food:secret"], userId: USER };
    const text = JSON.stringify(shoppingRankPayload(smuggled as unknown as { names: string[] }));
    for (const needle of ["budget", "80", "USD", "94110", "\"US\"", "country", "37.76", "-122.41", "female",
      "sex", "1990", "kidney", "condition", "food:secret", USER, "lat", "lon"]) expect(text, needle).not.toContain(needle);
    const names = (n: number) => Array.from({ length: n }, (_, i) => `Food ${i}`);
    expect(() => payload([])).toThrow();
    expect(() => payload(names(31))).toThrow();
    expect(() => payload(names(30))).not.toThrow();
    vi.stubEnv("JEV_HEALTH_GATE", "1");
    const gated = payload(["Eggs", "Kerrygold butter"]);
    expect([gated.state, jevCarriesHealth(gated)])
      .toEqual([{ foods: [{ id: "f0", name: "Eggs" }, { id: "f1", name: "a food" }] }, false]);
    vi.unstubAllEnvs();
    const open = payload(["Eggs", "Kerrygold butter"]);
    expect([JSON.stringify(open.state).includes("Kerrygold butter"), jevCarriesHealth(open),
      jevCarriesHealth(payload(["Eggs", "Spinach"]))]).toEqual([true, true, false]);
  });
});
describe("reorderOnly and rankShoppingCandidates", () => {
  it("reorders only known unique ids and appends omitted ids in input order", () => {
    expect(reorderOnly(["a", "b", "c", "d"], ["c", "zzz", "a", "c", 7, null, "a"])).toEqual(["c", "a", "b", "d"]);
    expect([reorderOnly(["a", "b"], []), reorderOnly(["a", "b"], ["x", "y"])]).toEqual([["a", "b"], ["a", "b"]]);
  });
  it("sorts by staple score, hides caller ids, and keeps unrated/unsure items after rated ones", async () => {
    const port = vi.fn<ShoppingRankPort>(async () => ({ buy_0: ans(0), buy_1: ans(2), buy_2: ans(1), buy_3: ans(2) }));
    expect([await rank(port), port.mock.calls[0][1]])
      .toEqual([{ order: [ids[1], ids[3], ids[2], ids[0]], provenance: JEV }, { userId: USER, deadlineMs: 3_000 }]);
    for (const id of ids) expect(JSON.stringify(port.mock.calls[0][0])).not.toContain(id);
    const partial = vi.fn<ShoppingRankPort>(async () => ({ buy_0: ans(2, 0.3), buy_1: ans(1), buy_2: ans(2),
      buy_3: ans(0, 0.2), buy_9: ans(2), extra: ans(2) }) as unknown as Record<string, ScoreAnswer>);
    const res = await rank(partial);
    expect([res.order, [...res.order].sort(), res.provenance]).toEqual([[ids[2], ids[1], ids[0], ids[3]], [...ids].sort(), JEV]);
  });
  it.each([["no usable score", async () => ({ buy_0: ans(2, 0.1) })], ["null port reply", async () => null],
    ["thrown port error", async () => { throw new Error("boom"); }]])(
    "falls back to plain order with app provenance on %s", async (_l, fn) => {
      expect(await rank(vi.fn<ShoppingRankPort>(fn))).toEqual({ order: ids, provenance: APP });
    });
  it("real systemOne without TYPESAFE_API_KEY makes no request and answers plain order", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try { expect([await rank(), fetch.mock.calls.length]).toEqual([{ order: ids, provenance: APP }, 0]); }
    finally { vi.unstubAllGlobals(); vi.restoreAllMocks(); }
  });
});
