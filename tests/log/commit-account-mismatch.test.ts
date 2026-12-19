/** Phase 9 §0.5a: a commit naming another account than the session's writes nothing. */
import { beforeEach, expect, it, vi } from "vitest";

const applyLogEntry = vi.fn(), getClaims = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createRequestClient: () => ({ auth: { getClaims } }) }));
vi.mock("@/lib/server/log", () => ({ applyLogEntry: (...a: unknown[]) => applyLogEntry(...a) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({}) }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: async () => {} }));
const { POST } = await import("@/app/api/log/commit/route");

beforeEach(() => {
  applyLogEntry.mockReset();
  getClaims.mockResolvedValue({ data: { claims: { sub: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" } }, error: null });
});

it("answers 409 account_mismatch for A's header on B's JWT and writes nothing", async () => {
  const res = await POST(new Request("https://x.test/api/log/commit", {
    method: "POST", body: JSON.stringify({ entry_id: crypto.randomUUID() }),
    headers: { "content-type": "application/json", "x-smc-account": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
  }));
  expect([res.status, await res.json(), applyLogEntry.mock.calls.length])
    .toEqual([409, expect.objectContaining({ error: "account_mismatch" }), 0]);
});
