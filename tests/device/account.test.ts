import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AccountChanged, AccountNotBound, accountBlob, accountFetch, accountHandle, accountJson, accountKey, accountText,
  assertCurrent, bindAccount, currentAccountOrNull, isCurrent, markAccountReady, onAccountGone, onAccountReady, unbindAccount,
} from "@/lib/device/account";
import { withAccount } from "@/lib/device/account-supabase";
import { A, B, clientFiles, deferred, readClient, stripComments } from "./_harness";

const FETCH_ALLOWED = new Set(["lib/device/account.ts", "lib/warm-client.ts", "lib/fetch-with-deadline.ts",
  "lib/client-error-reporter.ts", "lib/sign-in-client.ts"]);
const SUPA_EXEMPT = new Set(["lib/foods/facet-warm.ts", "lib/coach/suggest-policy.ts",
  "lib/coach/blocks/index.ts", "lib/profile/onboarding-state.ts"]);
const RAW_CALL = /\b(fetch|fetchWithDeadline|fetchFn|fetchImpl|doFetch|send|globalThis\.fetch)\s*\(/;
const call = (h: ReturnType<typeof bindAccount>, url: string, fetchImpl: unknown, opts = {}, init = {}) =>
  accountFetch(h, url, init, { fetchImpl: fetchImpl as never, ...opts });
beforeEach(() => unbindAccount());

describe("account binding", () => {
  it("handles unbound state, binding, rebind, switches, ready once, and gone", () => {
    expect(() => accountHandle()).toThrow(AccountNotBound);
    expect(currentAccountOrNull()).toBeNull();
    const [early, late, gone] = [vi.fn(), vi.fn(), vi.fn()];
    const stops = [onAccountReady(early), onAccountGone(gone)];
    const a1 = bindAccount(A);
    expect([accountHandle(), a1.userId, accountKey(a1, "coach:t1"), bindAccount(A)])
      .toEqual([a1, A, `smc:u:${A}:coach:t1`, a1]);
    expect(() => assertCurrent(a1)).not.toThrow();
    expect(early).not.toHaveBeenCalled();
    markAccountReady(a1); markAccountReady(bindAccount(A));
    expect(early).toHaveBeenCalledTimes(1); expect(early).toHaveBeenCalledWith(a1);
    stops.push(onAccountReady(late)); expect(late).toHaveBeenCalledWith(a1);
    bindAccount(B);
    expect(gone).toHaveBeenCalledWith(a1); stops.forEach((s) => s());
    expect(() => assertCurrent(a1)).toThrow(AccountChanged);
    expect(() => markAccountReady(a1)).toThrow(AccountChanged);
    unbindAccount(); expect([isCurrent(a1), isCurrent(bindAccount(A))]).toEqual([false, true]);
  });
});

describe("accountFetch and withAccount", () => {
  it("bounds a stalled 409 body by the caller's remaining budget", async () => {
    const { DEADLINES, DeadlineExceeded } = await import("@/lib/fetch-with-deadline");
    const saved = DEADLINES.undo; DEADLINES.undo = 40;
    try {
      const f = vi.fn(async () => new Response(new ReadableStream({ start() {} }), { status: 409 }));
      const started = Date.now();
      await expect(call(bindAccount(A), "/api/x", f, { budget: "undo" })).rejects.toBeInstanceOf(DeadlineExceeded);
      expect(Date.now() - started).toBeLessThan(1_000);
    } finally { DEADLINES.undo = saved; }
  });

  it("adds x-smc-account, keeps headers, rejects stale handles, and maps 409 account_mismatch", async () => {
    const [f, stale, a] = [vi.fn(async () => new Response("{}")), vi.fn(), bindAccount(A)];
    await call(a, "/api/x", f, {}, { headers: { accept: "application/json" } });
    const headers = new Headers((f.mock.calls[0] as unknown as [string, RequestInit])[1].headers);
    expect([headers.get("x-smc-account"), headers.get("accept")]).toEqual([A, "application/json"]);
    const mismatch = async () => Response.json({ error: "account_mismatch", message: "Another account." }, { status: 409 });
    await expect(call(a, "/api/log/commit", mismatch)).rejects.toBeInstanceOf(AccountChanged);
    const res = await call(a, "/api/x", async () => Response.json({ status: "conflict" }, { status: 409 }));
    expect([res.status, await res.json()]).toEqual([409, { status: "conflict" }]);
    bindAccount(B);
    await expect(call(a, "/api/x", stale)).rejects.toBeInstanceOf(AccountChanged);
    expect(stale).not.toHaveBeenCalled();
  });

  it("drops late responses and late body parses after the account changes", async () => {
    const [wait, a] = [deferred<Response>(), bindAccount(A)];
    const pending = call(a, "/api/coach/turn", () => wait.promise);
    bindAccount(B); wait.resolve(new Response(JSON.stringify({ reply: "A only" })));
    await expect(pending).rejects.toBeInstanceOf(AccountChanged);
    const a2 = bindAccount(A);
    const [r1, r2, r3] = await Promise.all(['{"x":1}', "t", "b"].map((b) => call(a2, "/api/x", async () => new Response(b))));
    await expect(accountJson(a2, r1)).resolves.toEqual({ x: 1 });
    bindAccount(B);
    await expect(accountText(a2, r2)).rejects.toBeInstanceOf(AccountChanged);
    await expect(accountBlob(a2, r3)).rejects.toBeInstanceOf(AccountChanged);
  });

  it("scans client code for raw /api/ calls and unwrapped Supabase calls", () => {
    const offenders: string[] = [];
    for (const file of clientFiles()) {
      if (FETCH_ALLOWED.has(file)) continue;
      const src = stripComments(readClient(file));
      if (/["'`]\/api\//.test(src) && RAW_CALL.test(src)) offenders.push(file);
      if (/href=\{?["'`]?[^}"'`]*\/api\//.test(src) || /href=\{exportHref/.test(src)) offenders.push(`${file} (href)`);
      if (/accountFetch\(/.test(src) && /\.(json|text|blob)\(\)/.test(src)) offenders.push(`${file} (raw body)`);
      if (/location\.(assign|replace|href)\s*[=(]\s*["'`]\/api\//.test(src)) offenders.push(`${file} (navigation to /api/)`);
    }
    const supa = clientFiles(/^(lib\/server|lib\/mcp|lib\/ai|app\/api|app\/sign-in)\//).filter((file) => {
      if (SUPA_EXEMPT.has(file)) return false;
      const src = readClient(file);
      return !src.includes('import "server-only"') && /\.(rpc|from)\(["'`]/.test(src) && !src.includes("withAccount(");
    });
    expect([offenders, supa]).toEqual([[], []]);
  });

  it("withAccount passes bound id, refuses stale handles, and drops late results", async () => {
    const [a, run, stale, wait] = [bindAccount(A), vi.fn(async (id: string) => id), vi.fn(async () => "x"), deferred<string>()];
    await expect(withAccount(a, run)).resolves.toBe(A);
    expect(run).toHaveBeenCalledWith(A);
    const pending = withAccount(a, () => wait.promise);
    bindAccount(B); wait.resolve("A's rows");
    await expect(pending).rejects.toBeInstanceOf(AccountChanged);
    await expect(withAccount(a, stale)).rejects.toBeInstanceOf(AccountChanged);
    expect(stale).not.toHaveBeenCalled();
  });
});
