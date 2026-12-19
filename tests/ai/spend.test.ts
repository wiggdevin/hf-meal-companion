import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_BACKGROUND_SPEND_CAP_USD, DEFAULT_GLOBAL_SPEND_CAP_USD, DEFAULT_INTERACTIVE_SHARE,
  interactiveShare, spendCapUsd, INTERACTIVE_RESERVATION_TTL_SECONDS, BACKGROUND_RESERVATION_TTL_SECONDS,
  DEFAULT_OPENROUTER_ATTEMPT_CEILING_USD, backgroundSpendCapUsd, globalSpendCapUsd, interactiveReserveUsd,
  openRouterAttemptCeilingUsd, openRouterAttemptCost, reserveSpend, settleSpend,
} from "@/lib/ai/spend";
import { sourceFiles } from "./_helpers";

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
type Rpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
const adminWith = (rpc: Rpc) => ({ rpc: vi.fn(rpc) });
const resRow = (over: Record<string, unknown>) => ({
  data: [{ reservation_id: "r1", allowed: true, reason: null, user_committed_usd: 0.1, global_committed_usd: 1, ...over }], error: null,
});
const BAD = ["abc", "NaN", "Infinity", "-Infinity", "-1", "-0.5", "0x10", "0x0", "1e2", "1e-3", "+1",
  "1,5", "1 2", ".", "1.", ".5", "1e999", "9999999999"];
const silenceErr = () => vi.spyOn(console, "error").mockImplementation(() => undefined);
const withEnv = (k: string, v: string, fn: () => unknown) => { vi.stubEnv(k, v); return fn(); };
const rsv = (a: unknown, amt: number, opts?: { background?: boolean }) => reserveSpend(a as never, "user-a", amt, opts);

describe("reserveSpend & OD01 splits (scale S2)", () => {
  it("reserves interactive/background calls with env caps and TTL constants", async () => {
    vi.stubEnv("AI_DAILY_SPEND_CAP_USD", "0.50");
    vi.stubEnv("AI_GLOBAL_DAILY_SPEND_CAP_USD", "12");
    const a1 = adminWith(async () => resRow({}));
    await expect(rsv(a1, 0.05)).resolves.toEqual({ id: "r1", amountUsd: 0.05 });
    expect(a1.rpc).toHaveBeenCalledWith("ai_spend_reserve_split", {
      p_user_id: "user-a", p_amount_usd: 0.05, p_user_cap_usd: 0.5, p_global_cap_usd: 12,
      p_ttl_seconds: 90, p_background: false, p_background_cap_usd: 3.6, p_interactive_reserve_usd: 0.35,
    });
    vi.unstubAllEnvs();
    vi.stubEnv("AI_BACKGROUND_DAILY_SPEND_CAP_USD", "4");
    vi.stubEnv("AI_INTERACTIVE_RESERVE_USD", "1.5");
    const a2 = adminWith(async () => resRow({ reservation_id: "r2" }));
    await rsv(a2, 0.05, { background: true });
    expect(a2.rpc).toHaveBeenCalledWith("ai_spend_reserve_split", expect.objectContaining({
      p_background: true, p_background_cap_usd: 4, p_interactive_reserve_usd: 1.5, p_ttl_seconds: 300,
    }));
    const a0 = adminWith(async () => resRow({ reservation_id: "r0", user_committed_usd: 0, global_committed_usd: 0 }));
    await expect(reserveSpend(a0 as never, "u", 0)).resolves.toEqual({ id: "r0", amountUsd: 0 });
    expect([INTERACTIVE_RESERVATION_TTL_SECONDS, BACKGROUND_RESERVATION_TTL_SECONDS]).toEqual([90, 300]);
  });
  it.each([NaN, Infinity, -Infinity, -0.01])("fails closed on a %s estimate", async (bad) => {
    silenceErr();
    const admin = adminWith(async () => ({ data: [], error: null }));
    for (const opts of [undefined, { background: true }]) {
      await expect(reserveSpend(admin as never, "u", bad, opts)).rejects.toMatchObject({ status: 503, code: "spend_unavailable" });
    }
    expect(admin.rpc).not.toHaveBeenCalled();
  });
  it("enforces caps, interactive share precedence, and background vs interactive isolation", async () => {
    expect([DEFAULT_GLOBAL_SPEND_CAP_USD, DEFAULT_BACKGROUND_SPEND_CAP_USD, DEFAULT_INTERACTIVE_SHARE,
      interactiveShare(), backgroundSpendCapUsd(), globalSpendCapUsd()]).toEqual([50, 10, 0.7, 0.7, 10, 50]);
    expect(interactiveReserveUsd()).toBeCloseTo(1.4, 10);
    vi.stubEnv("AI_GLOBAL_DAILY_SPEND_CAP_USD", "50");
    vi.stubEnv("AI_BACKGROUND_DAILY_SPEND_CAP_USD", "30");
    expect(backgroundSpendCapUsd()).toBeCloseTo(15, 10);
    expect(withEnv("AI_INTERACTIVE_SHARE", "0.9", backgroundSpendCapUsd)).toBeCloseTo(5, 10);
    expect(withEnv("AI_INTERACTIVE_RESERVE_USD", "0.5", interactiveReserveUsd)).toBe(0.5);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const calls: Record<string, unknown>[] = [];
    const admin = adminWith(async (_fn, args) => {
      calls.push(args);
      const refused = args.p_background === true;
      return resRow({ reservation_id: refused ? null : "r-turn", allowed: !refused,
        reason: refused ? "background_cap" : null, user_committed_usd: 0, global_committed_usd: 30 });
    });
    await expect(reserveSpend(admin as never, "u", 0.05, { background: true })).rejects.toMatchObject({ code: "spend_cap" });
    await expect(reserveSpend(admin as never, "u", 0.05)).resolves.toMatchObject({ id: "r-turn" });
    expect(calls.map((c) => c.p_background)).toEqual([true, false]);
    for (const reason of ["background_cap", "background_user_cap"]) {
      const a = adminWith(async () => resRow({ reservation_id: null, allowed: false, reason,
        user_committed_usd: 1, global_committed_usd: 10 }));
      await expect(rsv(a, 0.05, { background: true })).rejects.toMatchObject({ status: 429, code: "spend_cap" });
    }
    vi.stubEnv("AI_DAILY_SPEND_CAP_USD", "2");
    await expect(rsv(adminWith(async () => resRow({ reservation_id: null, allowed: false,
      reason: "user_cap", user_committed_usd: 1.99, global_committed_usd: 3 })), 0.05))
      .rejects.toMatchObject({ status: 429, code: "spend_cap", message: "daily AI spend cap reached: $1.99 of $2.00" });
    silenceErr();
    await expect(rsv(adminWith(async () => resRow({ reservation_id: null, allowed: false,
      reason: "global_cap", user_committed_usd: 0, global_committed_usd: 50 })), 0.05))
      .rejects.toMatchObject({ status: 429, code: "spend_cap" });
  });
  it.each([
    ["an error", async () => ({ data: null, error: { message: "down" } })],
    ["a throw", async () => { throw new Error("socket"); }],
    ["a malformed row", async () => ({ data: [{ nope: 1 }], error: null })],
    ["an allow with no id", async () => ({ data: [{ allowed: true }], error: null })],
  ] as [string, Rpc][])("refuses with 503 on %s", async (_l, rpc) => {
    silenceErr();
    await expect(reserveSpend(adminWith(rpc) as never, "user-a", 0.05)).rejects.toMatchObject({ status: 503, code: "spend_unavailable" });
  });
});
describe("spend env parsing & OpenRouter allowance", () => {
  it("parses valid reserve/share/cap values and rejects malformed ones", () => {
    const log = silenceErr();
    expect(BAD.map((b) => withEnv("AI_INTERACTIVE_RESERVE_USD", b, interactiveReserveUsd))).toEqual(Array(BAD.length).fill(1.4));
    const badShares = [...BAD, "0", "0.0", "0.0000001", "0.0000004", "1.000001", "2", "100", "1.5", "-1", "most"];
    expect(badShares.map((b) => withEnv("AI_INTERACTIVE_SHARE", b, interactiveShare))).toEqual(Array(badShares.length).fill(0.7));
    expect(["abc", "-5", "0x20", "1e1", "Infinity", "lots"].map((b) =>
      [withEnv("AI_GLOBAL_DAILY_SPEND_CAP_USD", b, globalSpendCapUsd), withEnv("AI_DAILY_SPEND_CAP_USD", b, spendCapUsd)]))
      .toEqual(Array(6).fill([50, 2]));
    expect(log).toHaveBeenCalled();
    expect([["", 1.4], ["0", 0], ["0.5", 0.5], ["1", 1], ["2", 2], [" 1.25 ", 1.25]]
      .map(([r, w]) => [withEnv("AI_INTERACTIVE_RESERVE_USD", String(r), interactiveReserveUsd), w]))
      .toEqual([["", 1.4], ["0", 0], ["0.5", 0.5], ["1", 1], ["2", 2], [" 1.25 ", 1.25]].map(([, w]) => [w, w]));
    vi.stubEnv("AI_INTERACTIVE_RESERVE_USD", "");
    vi.stubEnv("AI_INTERACTIVE_SHARE", "0.5");
    expect(withEnv("AI_DAILY_SPEND_CAP_USD", "4", interactiveReserveUsd)).toBe(2);
    const vals = [["0.000001", 0.000001], ["0.1", 0.1], ["0.5", 0.5], ["0.7", 0.7], ["1", 1], ["1.0", 1], [" 0.25 ", 0.25]] as const;
    expect(vals.map(([r]) => withEnv("AI_INTERACTIVE_SHARE", r, interactiveShare))).toEqual(vals.map(([, w]) => w));
    expect([withEnv("AI_INTERACTIVE_SHARE", "1", backgroundSpendCapUsd),
      withEnv("AI_INTERACTIVE_SHARE", "0x1", backgroundSpendCapUsd),
      withEnv("AI_DAILY_SPEND_CAP_USD", "0", spendCapUsd)]).toEqual([0, 10, 0]);
  });
  it("validates, clamps at 5, and warns on OpenRouter attempt allowance overshoot", () => {
    const log = silenceErr();
    expect(withEnv("AI_OPENROUTER_ATTEMPT_CEILING_USD", "5", openRouterAttemptCeilingUsd)).toBe(5);
    expect(log).not.toHaveBeenCalled();
    expect(withEnv("AI_OPENROUTER_ATTEMPT_CEILING_USD", "0.4", openRouterAttemptCeilingUsd)).toBe(0.4);
    for (const bad of ["0", "-1", "lots", "0x1", "Infinity", "NaN"]) {
      expect(withEnv("AI_OPENROUTER_ATTEMPT_CEILING_USD", bad, openRouterAttemptCeilingUsd)).toBe(DEFAULT_OPENROUTER_ATTEMPT_CEILING_USD);
    }
    for (const big of ["5.000001", "5.01", "1000"]) {
      expect(withEnv("AI_OPENROUTER_ATTEMPT_CEILING_USD", big, openRouterAttemptCeilingUsd)).toBe(5);
    }
    expect(log).toHaveBeenCalled();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("AI_OPENROUTER_ATTEMPT_CEILING_USD", "0.1");
    expect(openRouterAttemptCost(0.05)).toBe(0.05);
    expect(warn).not.toHaveBeenCalled();
    expect(openRouterAttemptCost(0.3)).toBe(0.3);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("allowance"), expect.anything());
  });
});
describe("settleSpend, systemOne call sites, and background purposes", () => {
  it("settles once, warns on overshoot, sweeps separately, and retries once without throwing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const ok = () => adminWith(async () => ({ data: true, error: null }));
    const [a1, a2, a3, a4] = [ok(), ok(), ok(), adminWith(async () => ({ data: null, error: { message: "down" } }))];
    await settleSpend(a1 as never, { id: "r1", amountUsd: 0.1 }, 0.3, { sweepChance: 0 });
    expect(a1.rpc).toHaveBeenCalledWith("ai_spend_settle", { p_reservation_id: "r1", p_actual_usd: 0.3 });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("bounded overshoot"), expect.anything());
    await settleSpend(a2 as never, { id: "r1", amountUsd: 0.1 }, 0.01, { sweepChance: 1 });
    expect(a2.rpc.mock.calls.map(([fn]) => fn)).toEqual(["ai_spend_settle", "ai_spend_sweep"]);
    await settleSpend(a3 as never, { id: "r1", amountUsd: 0.1 }, 0.004, { sweepChance: 0 });
    expect(a3.rpc).toHaveBeenCalledTimes(1);
    expect(a3.rpc).toHaveBeenCalledWith("ai_spend_settle", { p_reservation_id: "r1", p_actual_usd: 0.004 });
    const log = silenceErr();
    await expect(settleSpend(a4 as never, { id: "r1", amountUsd: 0.1 }, 0.01, { sweepChance: 0 })).resolves.toBeUndefined();
    expect(a4.rpc).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalled();
  });
  it("passes userId at every systemOne call site and registers all background purposes", async () => {
    const calls = ["lib", "app"].flatMap((r) => sourceFiles(r, /\.tsx?$/, /(?!)/)).flatMap((file) => {
      const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true,
        file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const found: { file: string; line: number; hasUserId: boolean }[] = [];
      const visit = (n: ts.Node) => {
        if (ts.isCallExpression(n) && ((ts.isIdentifier(n.expression) && n.expression.text === "systemOne")
          || (ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "systemOne"))) {
          const opts = n.arguments[1];
          const hasUserId = ts.isObjectLiteralExpression(opts) && opts.properties.some((p) => p.name?.getText(sf) === "userId");
          found.push({ file: path.relative(process.cwd(), file),
            line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, hasUserId });
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
      return found;
    });
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((c) => !c.hasUserId)).toEqual([]);
    const { BACKGROUND_PURPOSES, CALL_REGISTRY } = await import("@/lib/ai/call-registry");
    for (const p of BACKGROUND_PURPOSES) expect(Object.keys(CALL_REGISTRY)).toContain(p);
    expect([...BACKGROUND_PURPOSES].sort()).toEqual(["food_facets", "log_sanity", "weeklyReview"]);
  });
});
