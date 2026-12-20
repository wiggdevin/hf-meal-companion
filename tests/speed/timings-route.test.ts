/** T0 §1 / W070 — POST /api/timings auth, validation, size guard, service-role writes, and rate limit. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError, requireUser } from "@/lib/server/auth";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { POST as timings } from "@/app/api/timings/route";

vi.mock("@/lib/server/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn(),
}));
const admin = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => admin.client }));

const user = vi.mocked(requireUser);
const SESSION = { from: () => { throw new Error("session client used for client_timings"); } };
const ROW = {
  run_id: "9f1d2f7a-0c6e-4a1e-9d3b-1c2f5d8a7b10", path: "barcode", step: "decode",
  ms: 120, at: "2026-09-17T12:00:00.000Z", device: "iPhone",
};
const post = (body: unknown) => new Request("https://a.test/api/timings", {
  method: "POST", body: JSON.stringify(body),
  headers: { "content-type": "application/json", "x-forwarded-for": "1.1.1.1" },
});
function setupAdmin() {
  const inserts: { table: string; rows: unknown }[] = [];
  admin.client = {
    from: (table: string) => ({
      insert: async (rows: unknown) => { inserts.push({ table, rows }); return { error: null }; },
    }),
  };
  user.mockResolvedValue({ userId: "u1", client: SESSION as never });
  return inserts;
}

beforeEach(() => { resetRateLimits(); user.mockReset(); });

describe("POST /api/timings", () => {
  it("writes one row per step, stamped with the caller's own id", async () => {
    const inserts = setupAdmin();
    expect((await timings(post({ rows: [ROW, { ...ROW, step: "lookup", ms: 280 }] }))).status).toBe(202);
    expect(inserts[0]).toEqual({
      table: "client_timings",
      rows: [
        { user_id: "u1", ...ROW },
        { user_id: "u1", ...ROW, step: "lookup", ms: 280 },
      ],
    });
  });

  it("never takes a user_id from the body", async () => {
    const inserts = setupAdmin();
    await timings(post({ rows: [{ ...ROW, user_id: "u2" }] }));
    expect((inserts[0].rows as { user_id: string }[])[0].user_id).toBe("u1");
  });

  it("401s with no session, before any write", async () => {
    user.mockRejectedValue(new HttpError(401, "unauthorized", "Sign in to continue."));
    expect((await timings(post({ rows: [ROW] }))).status).toBe(401);
  });

  it("400s a path or a step outside the spec's vocabulary", async () => {
    setupAdmin();
    expect((await timings(post({ rows: [{ ...ROW, path: "everything" }] }))).status).toBe(400);
    expect((await timings(post({ rows: [{ ...ROW, step: "vibes" }] }))).status).toBe(400);
  });

  it("400s an empty batch, and refuses a batch past 8 KB before parsing it", async () => {
    setupAdmin();
    expect((await timings(post({ rows: [] }))).status).toBe(400);
    expect((await timings(post({ rows: Array(201).fill(ROW) }))).status).toBe(413);
  });

  it("answers 202 even when the insert fails — a lost mark is not her problem", async () => {
    admin.client = { from: () => ({ insert: async () => ({ error: { code: "XX000", message: "boom" } }) }) };
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    user.mockResolvedValue({ userId: "u1", client: SESSION as never });
    expect((await timings(post({ rows: [ROW] }))).status).toBe(202);
  });

  it("holds the caller to 60 posts a minute", async () => {
    setupAdmin();
    let last = 202;
    for (let i = 0; i < 62; i += 1) last = (await timings(post({ rows: [ROW] }))).status;
    expect(last).toBe(429);
  });
});
