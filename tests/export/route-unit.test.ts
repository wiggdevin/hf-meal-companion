/** Unit coverage for `/api/export` truncation notices (#45), continuation budgets (W012), and weight tie-breaker (#65). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireUser } from "@/lib/server/auth";
import { streamMeals } from "@/lib/server/export";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { exportReq, makeQueryBuilder } from "./_helpers";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/export", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/export")>()), streamMeals: vi.fn(),
}));
const { GET } = await import("@/app/api/export/route");
const user = vi.mocked(requireUser), meals = vi.mocked(streamMeals), get = (q: string) => GET(exportReq(q));
beforeEach(() => { resetRateLimits(); user.mockResolvedValue({ userId: "user-1", client: {} as never }); });
describe("GET /api/export unit", () => {
  it("emits truncation notice/cursor/header only when truncated", async () => {
    meals.mockResolvedValue({ rows: [], notices: [], next_cursor: "some-cursor" });
    expect(await (await get("kind=meals&format=csv")).text()).toMatch(/^# .*truncat/im);
    meals.mockResolvedValue({ rows: [], notices: [], next_cursor: null });
    const clean = await get("kind=meals&format=csv");
    expect(await clean.text()).not.toMatch(/truncat/i);
    expect([clean.headers.get("x-export-next-cursor"), clean.headers.get("x-export-notice-lines")]).toEqual([null, "0"]);
    meals.mockResolvedValue({ rows: [], notices: ["ODbL"], next_cursor: "abc_DEF-1" });
    const trunc = await get("kind=meals&format=csv");
    expect([trunc.headers.get("x-export-next-cursor"), trunc.headers.get("x-export-notice-lines")]).toEqual(["abc_DEF-1", "2"]);
    expect((await trunc.text()).trimEnd().split("\r\n").slice(-2)).toEqual([
      "# ODbL", "# Export truncated: more rows exist. Re-request with cursor=abc_DEF-1 to get the rest."]);
  });
  it.each([
    ["serves continuations after ten first pages", 10, () => "kind=meals&format=csv", "kind=meals&format=csv", 7],
    ["does not spend first-page budget on continuations", 20, (i: number) => `kind=meals&format=csv&cursor=c${i}`, null, 0],
    ["caps continuations at seventy an hour", 70, (i: number) => `kind=meals&format=csv&cursor=c${i}`,
      "kind=meals&format=csv&cursor=c70", 0],
    ["counts an empty cursor as a first page", 10, () => "kind=meals&format=csv&cursor=", "kind=meals&format=csv", 0],
  ])("%s", async (_name, n, q, blockedQ, extra) => {
    meals.mockImplementation(async () => ({ rows: [], notices: [], next_cursor: null }));
    for (let i = 0; i < n; i += 1) expect((await get(q(i))).status).toBe(200);
    expect((await get(blockedQ ?? "kind=meals&format=csv")).status).toBe(blockedQ ? 429 : 200);
    for (let i = 0; i < extra; i += 1) expect((await get(`kind=meals&format=csv&cursor=c${i}`)).status).toBe(200);
  });
  it("orders kind=weight by a unique tie-breaker in addition to start_time", async () => {
    let orders: string[] = [];
    user.mockResolvedValue({ userId: "user-1", client: { from: (t: string) => makeQueryBuilder((s) => {
      orders = s.orders.map((o) => o.col);
      return { data: [], error: null };
    }, t) } as never });
    expect((await get("kind=weight&format=json&page=0")).status).toBe(200);
    expect([orders.length > 1, orders.slice(1).includes("id")]).toEqual([true, true]);
  });
});
