import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/server/ratelimit";

const removed: string[] = [];
vi.mock("@/lib/server/media", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/media")>()),
  deleteMedia: vi.fn(async (_admin: unknown, path: string) => { removed.push(path); }),
}));
const OLD = "media/u1/11111111-1111-4111-8111-111111111111.jpg";
const rows = vi.hoisted(() => [] as { path: string; user_id: string }[]);
const thumbnails = vi.hoisted(() => [] as { path: string; user_id: string }[]);
const nullFilters = vi.hoisted(() => new Set<string>());
const selects = vi.hoisted(() => [] as string[]);
const linkedFilters = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({
  from: () => ({ select: (columns: string) => {
    selects.push(columns); let after: string | null = null;
    const source = columns.includes("log_entries") ? thumbnails : rows;
    const c = {
      not: (col: string, op: string, val: unknown) => { linkedFilters.push(`${col} not ${op} ${String(val)}`); return c; },
      lt: (col: string) => { if (source === thumbnails) linkedFilters.push(`${col} <`); return c; },
      is: (col: string, val: unknown) => { if (val === null) nullFilters.add(col); return c; },
      order: () => c, gt: (_k: string, val: string) => { after = val; return c; },
      range: async (start: number, end: number) => ({
        data: source.filter((r) => after === null || r.path > after).slice(start, end + 1), error: null }),
    };
    return c;
  } }),
  rpc: async () => ({ error: null }),
}) }));

import { GET, POST } from "@/app/api/jobs/media-sweep/route";

const req = (method: "GET" | "POST", token?: string) => new Request("https://a.test/api/jobs/media-sweep", {
  method, headers: token ? { authorization: `Bearer ${token}` } : {},
});
beforeEach(() => {
  resetRateLimits(); removed.length = 0; vi.stubEnv("CRON_SECRET", "s3cret");
  rows.splice(0, rows.length, { path: OLD, user_id: "u1" });
  thumbnails.length = 0; linkedFilters.length = 0;
});

describe("GET/POST /api/jobs/media-sweep", () => {
  it("rejects bad bearers, matches GET/POST, sweeps thumbnails, pages past 500, and skips foreign paths", async () => {
    for (const token of [undefined, "wrong"]) {
      expect((await GET(req("GET", token))).status).toBe(401); expect(removed).toEqual([]);
    }
    nullFilters.clear();
    const post = await POST(req("POST", "s3cret")); const postBody = await post.json(); removed.length = 0;
    const get = await GET(req("GET", "s3cret"));
    expect([get.status, await get.json(), removed, [...nullFilters].sort()])
      .toEqual([post.status, postBody, [OLD], ["deleted_at", "entry_id"]]);
    removed.length = 0; linkedFilters.length = 0; const THUMB = "media/u1/22222222-2222-4222-8222-222222222222.jpg";
    thumbnails.push({ path: THUMB, user_id: "u1" });
    expect(await (await POST(req("POST", "s3cret"))).json()).toEqual({ swept: 2, failed: 0 });
    expect([removed, selects.some((c) => c.includes("log_entries!inner(deleted_at)")), linkedFilters])
      .toEqual([[OLD, THUMB], true, ["entry_id not is null", "log_entries.deleted_at <"]]);
    removed.length = 0; thumbnails.length = 0;
    const many = Array.from({ length: 2_345 }, (_, i) => ({
      path: `media/u1/00000000-0000-4000-8000-${String(i).padStart(12, "0")}.jpg`, user_id: "u1" }));
    rows.splice(0, rows.length, ...many);
    expect(await (await POST(req("POST", "s3cret"))).json()).toEqual({ swept: 2_345, failed: 0 });
    expect([...removed].sort()).toEqual(many.map((r) => r.path));
    removed.length = 0; selects.length = 0;
    rows.splice(0, rows.length, { path: OLD, user_id: "u1" },
      { path: "media/u2/22222222-2222-4222-8222-222222222222.jpg", user_id: "u1" },
      { path: "media/u1/../u2/22222222-2222-4222-8222-222222222222.jpg", user_id: "u1" },
      { path: "u2/22222222-2222-4222-8222-222222222222.jpg", user_id: "u2" });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await (await POST(req("POST", "s3cret"))).json()).toEqual({ swept: 1, failed: 0, skipped: 3 });
    expect(removed).toEqual([OLD]);
    for (const c of selects) expect(c.split(",").map((s) => s.trim()).slice(0, 2)).toEqual(["path", "user_id"]);
    expect(spy).toHaveBeenCalledWith("media sweep skipped a path outside its owner's folder", expect.objectContaining({ userId: "u1" }));
    spy.mockRestore();
  });
});
