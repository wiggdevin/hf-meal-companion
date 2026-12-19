/** W037, audit 2026-10-10 A059, A102, A131, A150: the MCP route's scope and body gaps. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withTokenUser } from "@/lib/server/privileged";
import { memoryRateLimitStore, resetRateLimits, setRateLimitStore, type RateLimitStore } from "@/lib/server/ratelimit";
import { emulateTokenUser, type ScopeLog } from "@/tests/helpers/token-user-mock";
import { mcpJsonPost as post, mcpRpc } from "./_helpers";

vi.mock("@/lib/server/privileged", () => ({ withTokenUser: vi.fn() }));
const { POST } = await import("@/app/api/mcp/route");
const mockedWith = vi.mocked(withTokenUser);
let log: ScopeLog = { required: [] };
const tokenWith = (scopes: string[]) => mockedWith.mockImplementation(
  emulateTokenUser({ userId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", tokenId: "tok-1", scopes }, log) as never);
const call = (id: number, name: string) => JSON.parse(mcpRpc("tools/call", name, id));
const streamReq = (body: ReadableStream<Uint8Array>, token = "smc_x") => POST(new Request("https://app.test/api/mcp", {
  method: "POST", headers: { authorization: `Bearer ${token}` }, body, duplex: "half",
} as RequestInit));

beforeEach(() => { mockedWith.mockReset(); resetRateLimits(); log = { required: [] }; tokenWith(["read", "constraints:write"]); });
afterEach(() => setRateLimitStore(null));

describe("batch scopes (A059) & body guards (A102, A131, A150)", () => {
  it("enforces combined batch scopes while preserving write-only lone calls", async () => {
    const mixed = JSON.stringify([call(1, "get_constraints"), call(2, "set_constraints")]);
    tokenWith(["constraints:write"]);
    expect((await POST(post(mixed))).status).toBe(403);
    expect(log.required[0]).toEqual(expect.arrayContaining(["read", "constraints:write"]));
    const listBatch = JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "tools/list" }, call(2, "set_constraints")]);
    expect((await POST(post(listBatch))).status).toBe(403);

    tokenWith(["read", "constraints:write"]);
    const both = await POST(post(mixed));
    expect(both.status).not.toBe(403);
    expect(both.status).toBeLessThan(500);
    tokenWith(["constraints:write"]);
    log.required = [];
    expect((await POST(post(mcpRpc("tools/call", "set_constraints")))).status).not.toBe(403);
    expect(log.required[0]).toEqual(["constraints:write"]);
  });

  it.each(["[null]", "[1]", '["x"]', "[[]]", "[]", "null", "7"])("answers 400 for %s after auth", async (body) => {
    expect((await POST(post(body))).status).toBe(400);
    expect(mockedWith).toHaveBeenCalledTimes(1);
  });

  it("handles inherited names, body caps before/after auth, and IP-first rate limiting", async () => {
    tokenWith(["read"]);
    for (const name of ["constructor", "toString", "__proto__"]) {
      log.required = [];
      expect((await POST(post(mcpRpc("tools/call", name)))).status, name).not.toBe(403);
      expect(log.required[0], name).toEqual(["read"]);
    }
    mockedWith.mockClear();
    expect((await POST(post("{}", { headers: { "content-length": String(64 * 1024 + 1) } }))).status).toBe(413);
    expect(mockedWith).not.toHaveBeenCalled();

    let pulled = false;
    const tiny = new ReadableStream<Uint8Array>({ pull(c) { pulled = true; c.enqueue(new TextEncoder().encode("{}")); c.close(); } },
      { highWaterMark: 0 });
    mockedWith.mockRejectedValueOnce(Object.assign(new Error("no"), { status: 401 }));
    await streamReq(tiny, "smc_bad");
    expect(pulled).toBe(false);

    const chunk = new TextEncoder().encode("x".repeat(16 * 1024));
    let sent = 0;
    const big = new ReadableStream<Uint8Array>({ pull(c) { sent += 1; if (sent > 64) c.close(); else c.enqueue(chunk); } });
    expect((await streamReq(big)).status).toBe(413);
    expect(sent).toBeLessThan(10);

    const [memory, keys] = [memoryRateLimitStore(), [] as string[]];
    setRateLimitStore({ hit: (k, l, w) => { keys.push(k); return memory.hit(k, l, w); } } satisfies RateLimitStore);
    const headers = { "x-real-ip": "203.0.113.9" };
    for (let i = 0; i < 30; i += 1) await POST(post(mcpRpc("tools/call", "get_constraints"), { token: `t-${i}`, headers }));
    expect(keys[0]).toBe("mcp:pre:ip:203.0.113.9");
    keys.length = 0;
    for (let i = 30; i < 40; i += 1) expect((await POST(post("{}", { token: `fresh-${i}`, headers }))).status).toBe(429);
    expect(keys.filter((k) => k.startsWith("mcp:pre:") && !k.includes(":ip:"))).toEqual([]);
  });
});
