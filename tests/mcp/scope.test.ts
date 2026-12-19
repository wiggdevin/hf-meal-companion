import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { withTokenUser } from "@/lib/server/privileged";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { emulateTokenUser, type ScopeLog } from "@/tests/helpers/token-user-mock";
import { mcpJsonPost, mcpPost as post, mcpRpc as rpc } from "./_helpers";

vi.mock("@/lib/server/privileged", () => ({ withTokenUser: vi.fn() }));
const { POST } = await import("@/app/api/mcp/route");
const mockedWith = vi.mocked(withTokenUser);
let log: ScopeLog = { required: [] };
const tokenWith = (scopes: string[], userId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", tokenId = "tok-1") =>
  mockedWith.mockImplementation(emulateTokenUser({ userId, tokenId, scopes }, log) as never);

const RETIRED = ["add_food", "set_food_status", "get_day", "log_gut", "search_foods", "log_food", "rules"];
const READ = ["get_body_data", "get_expenditure_status", "get_targets", "get_constraints", "list_coach_messages",
  "get_today", "preview_day", "get_nutrition_totals", "get_target_history", "list_foods", "get_pending_proposals"];
const SPECIAL = { set_constraints: "constraints:write", log_water: "log:write", list_shopping_lists: "shopping:read",
  get_shopping_list: "shopping:read", add_shopping_item: "shopping:write", set_shopping_checked: "shopping:write",
  list_training_sessions: "health:read", get_workouts: "health:read", get_sleep: "health:read",
  get_dynamic_nutrition: "health:read", log_workout: "health:write", log_sleep: "health:write" };

describe("the MCP scope gate", () => {
  beforeEach(() => { mockedWith.mockReset(); resetRateLimits(); log = { required: [] }; tokenWith(["read", "constraints:write"]); });
  afterEach(() => vi.unstubAllEnvs());

  it("registers all 23 tools, omits retired names from F-031, enforces read/owner/batch/auth/size/rate checks", async () => {
    const res = await POST(mcpJsonPost(rpc("tools/list")));
    const line = (await res.text()).split("\n").find((l) => l.startsWith("data: "));
    const names = (JSON.parse(line!.slice(6)).result.tools as { name: string }[]).map((t) => t.name);
    expect(names.sort()).toEqual([...READ, ...Object.keys(SPECIAL)].sort());
    expect(names).not.toEqual(expect.arrayContaining(RETIRED));

    const features = readFileSync("docs/features.md", "utf8");
    const row = features.split("\n").find((l) => l.startsWith("| F-031 |"));
    expect(features).not.toContain("log_gut");
    expect(row, "F-031 row is missing").toBeTypeOf("string");
    expect(row).not.toContain("get_day");
    expect(row).not.toMatch(/MCP `[a-z_]+` tool/);

    for (const tool of READ) {
      log.required = [];
      await POST(post(rpc("tools/call", tool)));
      expect(log.required[0], tool).toEqual(["read"]);
    }
    log.required = []; await POST(post(rpc("tools/list"))); expect(log.required[0]).toEqual(["read"]);
    log.required = []; await POST(post(rpc("tools/call", "set_constraints")));
    expect(log.required[0]).toEqual(["constraints:write"]);

    tokenWith(["read"], "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", "tok-2");
    for (const tool of READ) expect((await POST(post(rpc("tools/call", tool)))).status, tool).not.toBe(404);

    const batch = JSON.stringify([JSON.parse(rpc("tools/call", "set_constraints", 1)), JSON.parse(rpc("tools/call", "get_targets", 2))]);
    log.required = []; expect((await POST(post(batch))).status).toBe(403);
    expect(log.required[0]).toEqual(["constraints:write", "read"]);

    mockedWith.mockRejectedValueOnce(new HttpError(403, "forbidden", 'Token lacks the "constraints:write" scope.'));
    expect((await POST(post(rpc("tools/call", "set_constraints")))).status).toBe(403);
    mockedWith.mockRejectedValueOnce(new HttpError(401, "unauthorized", "Unknown, revoked or expired token."));
    const unauth = await POST(post(rpc("tools/list")));
    expect([unauth.status, unauth.headers.get("www-authenticate")]).toEqual([401, "Bearer"]);

    resetRateLimits(); mockedWith.mockClear();
    expect((await POST(post(JSON.stringify({ pad: "x".repeat(70_000) })))).status).toBe(413);
    expect((await POST(post("not json"))).status).toBe(400);
    expect(mockedWith).toHaveBeenCalledTimes(2);

    resetRateLimits(); mockedWith.mockClear();
    let repeated!: Response;
    for (let i = 0; i < 31; i += 1) repeated = await POST(post(rpc("tools/list")));
    expect([repeated.status, mockedWith.mock.calls.length]).toEqual([429, 30]);
    resetRateLimits(); mockedWith.mockClear();
    let distinct!: Response;
    for (let i = 0; i < 31; i += 1) distinct = await POST(post(rpc("tools/list"), { token: `fake-token-${i}` }));
    expect(distinct.status).toBe(429);
    expect(mockedWith.mock.calls.length).toBeLessThan(31);
  });

  it.each(Object.entries(SPECIAL))("requires exact scope for %s", async (name, scope) => {
    tokenWith(["read"]);
    expect((await POST(post(rpc("tools/call", name)))).status).toBe(403);
    expect(log.required[0]).toEqual([scope]);
  });

  it.each(READ)("refuses %s without read", async (name) => {
    tokenWith(["shopping:read", "health:read"]);
    expect((await POST(post(rpc("tools/call", name)))).status).toBe(403);
  });
});
