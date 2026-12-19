// scripts/recompute-target.ts: argument parsing and production write guard.
import { afterEach, describe, expect, it, vi } from "vitest";

const adminClient = vi.fn(() => { throw new Error("adminClient must not be reached"); });
vi.mock("@/lib/server/admin", () => ({ adminClient: () => adminClient() }));
const { main, parseArgs } = await import("../../scripts/recompute-target");

const [USER, PROD] = ["40707946-c07f-4b3d-b960-68bb754e7660", "https://fivatgdpuenszxxnijpc.supabase.co"];
const [origUrl, origTest] = [process.env.SUPABASE_URL, process.env.SUPABASE_TEST_URL];
const setEnv = (k: string, v: string | undefined) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };

afterEach(() => { setEnv("SUPABASE_URL", origUrl); setEnv("SUPABASE_TEST_URL", origTest); adminClient.mockClear(); });

describe("recompute-target", () => {
  it("parses valid args and rejects invalid ones", () => {
    for (const [argv, msg] of [
      [[], "--user-id"], [["--user-id", "nope"], "--user-id"],
      [["--user-id", USER, "--date", "3 Oct"], "YYYY-MM-DD"],
      [["--user-id", USER, "--date", "2026-99-99"], "YYYY-MM-DD"],
      [["--user-id", USER, "--date", "2026-02-30"], "YYYY-MM-DD"],
      [["--user-id", USER, "--date"], "needs a value"],
      [["--user-id", USER, "--date", "--fix"], "needs a value"],
      [["--user-id", USER, "--all"], "unknown argument"],
    ] as const) expect(() => parseArgs([...argv])).toThrow(msg);
    expect(parseArgs(["--user-id", USER, "--fix"]))
      .toEqual({ userId: USER, date: undefined, fix: true, production: false });
  });
  it.each([
    [PROD, undefined, ["--user-id", USER, "--fix"], "without --production", 0],
    [PROD, undefined, ["--user-id", USER, "--fix", "--production"], "adminClient must not be reached", 1],
    [undefined, PROD, ["--user-id", USER, "--fix"], "without --production", 0],
    ["https://example.invalid", undefined, ["--user-id", USER, "--fix"], "cannot identify", 0],
    ["https://abcdefghijklmnopqrst.supabase.co", undefined, ["--user-id", USER, "--fix", "--production"], "not production", 0],
  ])("guards SUPABASE_URL=%s TEST=%s args=%j", async (url, testUrl, argv, msg, calls) => {
    setEnv("SUPABASE_URL", url); setEnv("SUPABASE_TEST_URL", testUrl);
    await expect(main(argv)).rejects.toThrow(msg);
    expect(adminClient).toHaveBeenCalledTimes(calls);
  });
});
