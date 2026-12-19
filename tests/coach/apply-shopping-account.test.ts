// @vitest-environment jsdom
/** W020: shopping adds keep one account end-to-end, handle lost answers/races, and guard lazy chunk loads. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, ACCOUNT_HEADER, bindAccount, unbindAccount } from "@/lib/device/account";
import { applyAddToShoppingList, SHOPPING_SWITCH_PARTIAL_REASON } from "@/lib/coach/apply-shopping";
import { TEST_USER } from "@/tests/helpers/account";
import { withWebLocks } from "./fixtures/web-locks";
import { jsonRes } from "./_w4c1_helpers";

type Call = { url: string; method: string; account: string | null };
const action = { kind: "add_to_shopping_list" as const, names: ["eggs", "oat milk"], actionId: "a1", flagged: [] as string[] };
const PERIOD = { id: "p1", startDate: "2026-10-01", endDate: "2026-10-07", revision: 1 };
const ctx = { tz: "America/Denver", now: new Date("2026-10-02T12:00:00Z") };
const rebind = () => { unbindAccount(); bindAccount(TEST_USER); };

function stubRoutes(switchOn: (call: Call) => boolean,
  lose: (call: Call & { name?: string }) => boolean = () => false, live = new Map<string, string>()): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const call = { url, method: init.method ?? "GET", account: new Headers(init.headers).get(ACCOUNT_HEADER) };
    calls.push(call);
    if (switchOn(call)) { unbindAccount(); bindAccount("other-user"); }
    const name = init.body ? (JSON.parse(String(init.body)) as { line?: { name: string } }).line?.name : undefined;
    const response = (() => {
      if (url === "/api/recipes/access") return jsonRes({ enabled: true });
      if (url.split("?")[0] === "/api/shopping/periods") return jsonRes({ periods: [PERIOD] });
      if (url.endsWith("/lines") && call.method === "POST") {
        const sent = JSON.parse(String(init.body)) as { requestId: string; line: { name: string } };
        const created = !live.has(sent.requestId); live.set(sent.requestId, sent.line.name);
        return jsonRes({ created, line: { id: sent.requestId, periodId: PERIOD.id, name: sent.line.name, revision: 1 } }, 201);
      }
      live.delete(decodeURIComponent(url.split("/").pop() ?? "")); return jsonRes({ deleted: true, name });
    })();
    if (lose({ ...call, name })) throw new TypeError("Failed to fetch");
    return response;
  }));
  return calls;
}

beforeEach(() => { localStorage.clear(); rebind(); withWebLocks(); });
afterEach(() => { vi.unstubAllGlobals(); unbindAccount(); });

describe("add_to_shopping_list guards", () => {
  it("stops on account switch during access check, list read, add, or rejected list read", async () => {
    const run = async (sw: (c: Call) => boolean, lose?: (c: Call) => boolean) => {
      rebind();
      const calls = stubRoutes(sw, lose);
      const err = await applyAddToShoppingList(action, ctx).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AccountChanged);
      expect(calls.every((c) => c.account === TEST_USER)).toBe(true);
      return { calls, err: err as Error };
    };
    expect((await run((c) => c.url === "/api/recipes/access")).calls)
      .toEqual([{ url: "/api/recipes/access", method: "GET", account: TEST_USER }]);
    expect((await run((c) => c.url.startsWith("/api/shopping/periods?"))).calls.filter((c) => c.method !== "GET")).toEqual([]);
    const post = await run((c) => c.method === "POST");
    expect([post.err.message, post.calls.filter((c) => c.method === "POST").length, post.calls.filter((c) => c.method === "DELETE")])
      .toEqual([SHOPPING_SWITCH_PARTIAL_REASON, 1, []]);
    expect((await run((c) => c.url.startsWith("/api/shopping/periods?"), (c) => c.url.startsWith("/api/shopping/periods?")))
      .calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("reports uncertain lines on lost answers and never deletes another tab's line", async () => {
    const lost = async (loseDel: boolean, want: string) => {
      const live = new Map<string, string>();
      const calls = stubRoutes(() => false, (c) => (c.method === "POST" && c.name === "oat milk") || (loseDel && c.method === "DELETE"),
        live);
      const res = await applyAddToShoppingList(action, ctx);
      expect([...live.values()]).toEqual(["oat milk"]);
      expect(res).toEqual({ status: "failed", reason: want });
      return { calls, res: res as { reason: string } };
    };
    const r1 = await lost(false, "I couldn't confirm that every item saved. oat milk may still be on your list, and this card can't "
      + "undo it. Check Shopping and remove it there.");
    expect(r1.calls.filter((c) => c.method === "POST")).toHaveLength(3);
    const r2 = await lost(true, "I couldn't confirm that every item saved. eggs and oat milk may still be on your list, and this "
      + "card can't undo them. Check Shopping and remove them there.");
    expect(r2.res.reason).not.toMatch(/is still|are still/);

    const live3 = new Map<string, string>(); let refused = 0; stubRoutes(() => false, () => false, live3);
    const routes = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
      if (String(init.body ?? "").includes("oat milk") && refused < 2) {
        if ((refused += 1) === 2) await new Promise((r) => setTimeout(r, 100));
        return jsonRes({ error: "too_many_requests" }, 429);
      }
      return routes(url, init);
    }));
    const openTab = async () => {
      vi.resetModules(); (await import("@/lib/device/account")).bindAccount(TEST_USER);
      return (await import("@/lib/coach/apply-shopping")).applyAddToShoppingList;
    };
    const [one, two] = [await openTab(), await openTab()];
    const first = one(action, ctx);
    await vi.waitFor(() => expect(refused).toBe(2), { interval: 5 });
    const results = await Promise.all([first, two(action, ctx)]);
    expect(results.map((r) => r.status)).toEqual(["failed", "applied"]);
    const tok = results[1].status === "applied" ? results[1].token as { lines: { id: string; name: string }[] } : null;
    expect(tok?.lines.map((l) => live3.get(l.id))).toEqual(["eggs", "oat milk"]);
  });
});

describe("lazy shopping module load", () => {
  const add = vi.fn(async () => ({ status: "applied", token: {} }));
  const tap = async (during: (acct: typeof import("@/lib/device/account")) => void) => {
    add.mockClear(); vi.resetModules();
    const acct = await import("@/lib/device/account"); acct.unbindAccount(); acct.bindAccount(TEST_USER);
    vi.doMock("@/lib/coach/apply-online", () => { during(acct); return { applyAddToShoppingList: add, undoAddToShoppingList: vi.fn() }; });
    const { applyBindingFor } = await import("@/lib/coach/actions/apply");
    return applyBindingFor("add_to_shopping_list")!.apply(
      { kind: "add_to_shopping_list", actionId: "a1", names: ["eggs"], flagged: [] } as never, { tz: "UTC" });
  };
  afterEach(() => vi.doUnmock("@/lib/coach/apply-online"));

  it("adds for the tapping account, and writes nothing on switch or load failure", async () => {
    await tap(() => {}); expect(add).toHaveBeenCalledOnce();
    const err = await tap((a) => { a.unbindAccount(); a.bindAccount("22222222-2222-4222-8222-222222222222"); }).catch((e: unknown) => e);
    expect((err as Error).name).toBe("AccountChanged"); expect(add).not.toHaveBeenCalled();
    await expect(tap(() => { throw new Error("chunk"); })).rejects.toThrow(/did not load\. Connect and try again\./);
    expect(add).not.toHaveBeenCalled();
  });
});
