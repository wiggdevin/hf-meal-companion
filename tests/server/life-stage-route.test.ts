import { beforeEach, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { expectJson, jsonReq, makeFakeSupabase, type DbRow } from "./_helpers";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), limit: vi.fn() }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: mocks.auth }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: mocks.limit }));
const { GET } = await import("@/app/api/nutrition/life-stage/route");
const get = () => GET(jsonReq("http://test/api/nutrition/life-stage"));
const account = (conditions: string[], profiles: string[] = []) => mocks.auth.mockResolvedValue({ userId: "u1", client: makeFakeSupabase({
  constraint_profiles: [{ user_id: "u1", conditions }, { user_id: "u2", conditions: ["Pregnant"] }],
  user_dietary_profiles: profiles.map((profile_id): DbRow => ({ user_id: "u1", profile_id, source: "user_stated" })),
}) });
beforeEach(() => { vi.clearAllMocks(); mocks.limit.mockResolvedValue(undefined); });
it.each([
  ["nothing recorded", [], [], []], ["the setup answer", ["Pregnant"], [], ["pregnancy"]],
  ["the food profile", [], ["lactation"], ["breastfeeding"]], ["other conditions stay out", ["Kidney disease"], ["ckd"], []],
  ["plain words, any case", ["pregnant", "I'm breast-feeding."], [], ["pregnancy", "breastfeeding"]], ["how far along", ["20 weeks pregnant"], [], ["pregnancy"]],
  ["words about another time or none", ["Pregnancy loss last year", "Not pregnant", "Trying to get pregnant", "Stopped breastfeeding"], [], []],
] as const)("answers this account's own life stage: %s", async (_n, conditions, profiles, stages) => {
  account([...conditions], [...profiles]);
  const res = await get();
  expect([await expectJson(res, 200), res.headers.get("Cache-Control")]).toEqual([{ stages }, "no-store"]);
  expect(mocks.limit).toHaveBeenCalledWith("nutrition:life-stage:u1", 60, 60);
});
it.each(["constraint_profiles", "user_dietary_profiles"])("says it could not read %s instead of answering none", async (table) => {
  mocks.auth.mockResolvedValue({ userId: "u1", client: makeFakeSupabase({}, { onQuery: (q) => q.table === table ? { data: null, error: { message: "down" } } : undefined }) });
  expect((await get()).status).toBe(503);
});
it("answers nothing without a session", async () => {
  mocks.auth.mockRejectedValue(new HttpError(401, "unauthorized", "Sign in."));
  expect((await get()).status).toBe(401);
  expect(mocks.limit).not.toHaveBeenCalled();
});
