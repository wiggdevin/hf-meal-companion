/** W125 (T2 D2): GET /api/media/thumbnail signs only the caller's own kept thumbnail, private and uncached. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), limit: vi.fn() }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: mocks.auth }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: mocks.limit }));
const { GET } = await import("@/app/api/media/thumbnail/route");

const USER = "11111111-1111-4111-8111-111111111111";
const ENTRY = "22222222-2222-4222-8222-222222222222";
const OWN = `media/${USER}/33333333-3333-4333-8333-333333333333.jpg`;
const req = (entry: string) => new Request(`http://test/api/media/thumbnail?entry=${entry}`);

function client(row: { data: unknown; error: unknown }, signed = { data: { signedUrl: "https://x/s?t=1" }, error: null }, entryDeleted = false) {
  const filters: unknown[][] = [];
  // As the database does it: the row of a deleted entry is left out only when the read asks for that.
  const asked = () => filters.some(([m, column, value]) => m === "is" && column === "log_entries.deleted_at" && value === null)
    && filters.some(([m, columns]) => m === "select" && String(columns).includes("log_entries!inner("));
  const gone = () => entryDeleted && asked();
  const q: Record<string, unknown> = { maybeSingle: async () => (gone() ? { data: null, error: null } : row) };
  for (const m of ["select", "eq", "is", "order", "limit"]) q[m] = (...a: unknown[]) => { filters.push([m, ...a]); return q; };
  const sign = vi.fn(async () => signed);
  return { filters, sign, c: { from: () => q, storage: { from: () => ({ createSignedUrl: sign }) } } };
}

beforeEach(() => { vi.clearAllMocks(); });

describe("GET /api/media/thumbnail", () => {
  it("signs the caller's own kept thumbnail for an hour, no-store, scoped by user/entry/kind/deleted_at", async () => {
    const { c, sign, filters } = client({ data: { path: OWN }, error: null });
    mocks.auth.mockResolvedValue({ userId: USER, client: c });
    const res = await GET(req(ENTRY));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({ url: "https://x/s?t=1", expiresInSeconds: 3600 });
    expect(sign).toHaveBeenCalledWith(`${USER}/33333333-3333-4333-8333-333333333333.jpg`, 3600);
    for (const f of [["eq", "entry_id", ENTRY], ["eq", "user_id", USER], ["eq", "kind", "image"], ["is", "deleted_at", null]]) {
      expect(filters).toContainEqual(f);
    }
    expect(mocks.limit).toHaveBeenCalledWith(`media:thumbnail:user:${USER}`, 120, 60);
  });

  it("signs nothing for a photo whose log entry was deleted", async () => {
    const { c, sign } = client({ data: { path: OWN }, error: null }, undefined, true);
    mocks.auth.mockResolvedValue({ userId: USER, client: c });
    expect(await (await GET(req(ENTRY))).json()).toEqual({ url: null });
    expect(sign).not.toHaveBeenCalled();
  });

  it("answers null for missing row, foreign path, or storage sign error", async () => {
    const other = "media/44444444-4444-4444-8444-444444444444/33333333-3333-4333-8333-333333333333.jpg";
    for (const [data, signed] of [[null, undefined], [{ path: other }, undefined],
      [{ path: OWN }, { data: null, error: { message: "no" } }]] as const) {
      const { c, sign } = client({ data, error: null }, signed as never);
      mocks.auth.mockResolvedValue({ userId: USER, client: c });
      expect(await (await GET(req(ENTRY))).json()).toEqual({ url: null });
      if (!signed) expect(sign).not.toHaveBeenCalled();
    }
  });

  it("returns 400 bad id, 503 read error, and 401 before rate limiter", async () => {
    mocks.auth.mockResolvedValue({ userId: USER, client: client({ data: null, error: { code: "x" } }).c });
    expect((await GET(req("nope"))).status).toBe(400);
    expect((await GET(req(ENTRY))).status).toBe(503);
    mocks.limit.mockClear();
    mocks.auth.mockRejectedValue(new HttpError(401, "unauthorized", "Sign in."));
    expect((await GET(req(ENTRY))).status).toBe(401);
    expect(mocks.limit).not.toHaveBeenCalled();
  });
});
