import { beforeEach, expect, it, vi } from "vitest";
import { claimsOf, expectJson, jsonReq, repeatUuid } from "./_helpers";
const getClaims = vi.fn();
const noQuery = () => { throw new Error("no query may run"); };
vi.mock("@/lib/supabase/server", () => ({
  createRequestClient: () => ({ auth: { getClaims }, from: noQuery, rpc: noQuery }),
  applyCookies: (res: Response) => res,
}));
beforeEach(() => { getClaims.mockResolvedValue(claimsOf(repeatUuid("b"))); });
const ROUTES: Array<[string, () => Promise<Record<string, unknown>>, string, string, unknown?]> = [
  ["export", () => import("@/app/api/export/route"), "GET", "/api/export?kind=meals&format=csv"],
  ["weigh-in", () => import("@/app/api/health/weigh-in/route"), "POST", "/api/health/weigh-in",
    { localDate: "2026-09-22", lb: 170, tz: "UTC" }],
  ["sync ops", () => import("@/app/api/sync/ops/route"), "POST", "/api/sync/ops", { ops: [] }],
  ["sync changes", () => import("@/app/api/sync/changes/route"), "GET", "/api/sync/changes?since=0"],
  ["log commit", () => import("@/app/api/log/commit/route"), "POST", "/api/log/commit", {}],
  ["targets", () => import("@/app/api/targets/route"), "GET", "/api/targets"],
];
it.each(ROUTES)("%s refuses missing account header with 401", async (_n, load, method, path, body) => {
  const handler = (await load())[method] as (req: Request) => Promise<Response>;
  expect(await expectJson(await handler(jsonReq(`https://app.test${path}`, body, { method })), 401))
    .toMatchObject({ error: "account_header_required" });
});
