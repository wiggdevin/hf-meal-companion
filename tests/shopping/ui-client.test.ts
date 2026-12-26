// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import {
  acceptShopping, addManualShoppingLine, addToCurrentShoppingList, confirmPantryForLine,
  createShoppingPeriod, getShoppingPeriod, listPantry, listShoppingPeriods,
  patchShoppingLine, patchShoppingPurchaseWindow, previewShopping, type ManualLineExtra,
} from "@/lib/shopping-client";
import { defaultShoppingDraft } from "@/lib/shopping/contracts";
import { parseRuleMark } from "@/lib/shopping/rule-mark-wire";
import type { ShoppingLine, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { localDate } from "@/lib/recipes-hub/put-in-meal";
import { jsonRes, sentCall, serveBodies, stubJson } from "./_s3_ui";

const blocked = { verdict: "blocked", reason: "Peanut butter has peanut, which your rules exclude." } as const;
const unknown = { verdict: "unknown", reason: "We couldn't check Granola against your food rules." } as const;
const draft = defaultShoppingDraft("2026-09-27", "America/Denver");
const cov = { periods: [{ id: "p1", startDate: "2026-10-01", endDate: "2026-10-07", revision: 1 }] };
const rebind = () => { unbindAccount(); bindAccount(TEST_USER); };
const addCur = (names: string[], day = "2026-10-02") => addToCurrentShoppingList(names, day, "America/Denver");
beforeEach(rebind);
afterEach(() => { vi.unstubAllGlobals(); unbindAccount(); });

describe("shopping client requests and ruleMark wire validation", () => {
  it("patches lines/windows, creates/lists periods, sends manual lines, and previews/accepts", async () => {
    const s1 = stubJson(200, { line: { id: "l1", periodId: "p1", revision: 4, checked: true } });
    await patchShoppingLine({ id: "l1", periodId: "p1", revision: 4 } as ShoppingLine, { checked: true });
    expect([sentCall(s1).url, sentCall(s1).init.method, sentCall(s1).body])
      .toEqual(["/api/shopping/periods/p1/lines/l1", "PATCH",
        { expectedRevision: 4, patch: { checked: true }, requestId: expect.any(String) }]);
    const s2 = stubJson(200, { purchaseWindow: { id: "w1", periodId: "p1", revision: 3, checked: true } });
    await patchShoppingPurchaseWindow({ id: "w1", periodId: "p1", revision: 3 } as ShoppingPurchaseWindow, { checked: true });
    expect([sentCall(s2).url, sentCall(s2).body]).toEqual(["/api/shopping/periods/p1/purchase-windows/w1",
      { expectedRevision: 3, patch: { checked: true }, requestId: expect.any(String) }]);
    const s3 = stubJson(201, { period: { id: "p1" } }); await createShoppingPeriod(draft);
    expect([sentCall(s3).body.period, Boolean(sentCall(s3).body.requestId)]).toEqual([draft, true]);
    const s4 = stubJson(200, { periods: [] }); await listShoppingPeriods();
    expect(s4.mock.calls[0][0]).toBe("/api/shopping/periods");
    const s5 = stubJson(200, { line: { id: "m1" } }); await addManualShoppingLine("p1", "Soap", "manual-request");
    expect(sentCall(s5).body).toMatchObject({ requestId: "manual-request",
      line: { origin: "manual", category: "manual", name: "Soap", identity: null, sources: [], checked: false } });
    const s6 = serveBodies({ previewId: "proof" }, { period: null, lines: [] });
    const basket = [{ foodRefId: null, foodDbId: "carrot-raw", catalogFoodRevisionId: null,
      purchaseState: "raw" as const, variantKey: "plain" }];
    await previewShopping({ draft, basket }, { id: "period-1", revision: 4 } as never);
    await acceptShopping("proof", "request-1");
    expect([sentCall(s6, 0).body, sentCall(s6, 1).body])
      .toEqual([{ periodId: "period-1", expectedRevision: 4, draft, basket, today: localDate() }, { previewId: "proof", requestId: "request-1" }]);
  });
  it("changes no line for another person than the one it was asked for", async () => {
    const line = { id: "l1", periodId: "p1", revision: 4 } as ShoppingLine, s = stubJson(200, { line }), before = bindAccount(TEST_USER);
    await patchShoppingLine(line, { storePlaceId: "a" }, before); expect(s).toHaveBeenCalledOnce();
    unbindAccount(); bindAccount("22222222-2222-4222-8222-222222222222");
    await expect(patchShoppingLine(line, { storePlaceId: "a" }, before)).rejects.toBeInstanceOf(AccountChanged); expect(s).toHaveBeenCalledOnce();
  });
  it("sends the note and the store of a new item, and marks one that the app proposed", async () => {
    const sent = async (extra?: ManualLineExtra) => {
      const s = stubJson(200, { line: { id: "m1" } }); await addManualShoppingLine("p1", "Rice", "r1", undefined, extra); return sentCall(s).body.line;
    };
    expect(await sent({ note: "2 lb", storePlaceId: "s1", suggested: true })).toMatchObject({ note: "2 lb", storePlaceId: "s1", purchaseConversionStatus: "estimated" });
    const plain = await sent(); expect([plain.note, plain.purchaseConversionStatus, "storePlaceId" in plain]).toEqual([null, "unknown", false]);
  });
  it("sends the record of a food, and drops it when the person gives the line another name", async () => {
    const identity = { foodRefId: "ref-1", foodDbId: null, catalogFoodRevisionId: null, purchaseState: "as_purchased" as const, variantKey: "as_purchased" };
    const added = stubJson(200, { line: { id: "m1" } }); await addManualShoppingLine("p1", "Miso", "r1", undefined, { identity }); expect(sentCall(added).body.line.identity).toEqual(identity);
    const patched = async (line: Partial<ShoppingLine>, change: Parameters<typeof patchShoppingLine>[1]) => {
      const s = stubJson(200, { line: { id: "m1" } }); await patchShoppingLine({ id: "m1", periodId: "p1", revision: 1, name: "Miso", origin: "manual", identity, ...line } as ShoppingLine, change); return sentCall(s).body.patch;
    };
    expect(await patched({}, { name: "Peanut butter" })).toEqual({ name: "Peanut butter", identity: null, purchaseConversionStatus: "unknown" });
    expect(await patched({ identity: null, purchaseConversionStatus: "estimated" }, { name: "Protein bar" })).toEqual({ name: "Protein bar", identity: null, purchaseConversionStatus: "unknown" });
    expect([await patched({}, { name: "Miso" }), await patched({}, { name: "MISO" }), await patched({}, { checked: true }), await patched({ identity: null }, { name: "Tea" }), await patched({ origin: "plan" }, { name: "Tea" })])
      .toEqual([{ name: "Miso" }, { name: "MISO" }, { checked: true }, { name: "Tea" }, { name: "Tea" }]);
  });
  it("handles rule_review_required, stale 409, account switch races, auto-create once, and uncertain flags", async () => {
    stubJson(409, { error: "rule_review_required", message: "A dated food rule needs review." });
    await expect(previewShopping({ draft: defaultShoppingDraft("2026-09-27", "UTC"), basket: [] }, null))
      .rejects.toThrow(/Confirm your food rules/);
    stubJson(409, { error: "stale" });
    await expect(patchShoppingLine({ id: "l1", periodId: "p1", revision: 1 } as ShoppingLine, { checked: true }))
      .rejects.toThrow(/changed elsewhere/);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 422, json: async () => {
      bindAccount("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"); return { error: "needs_profile", message: "Old" };
    } }));
    await expect(listShoppingPeriods()).rejects.toBeInstanceOf(AccountChanged);
    rebind(); const calls: { url: string; method: string }[] = []; const periods: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
      const b = init.body ? JSON.parse(String(init.body)) : null; calls.push({ url, method: init.method ?? "GET" });
      if (url.startsWith("/api/shopping/periods?") || (url === "/api/shopping/periods" && !init.method)) return jsonRes({ periods });
      if (url === "/api/shopping/periods" && init.method === "POST") {
        const p = { id: "p9", ...b.period, revision: 1 }; periods.push(p); return jsonRes({ period: p }, 201);
      }
      return jsonRes({ line: { id: `l${calls.length}`, periodId: "p9", ...b.line } }, 201);
    }));
    const first = await addCur(["eggs", "oat milk"]); await addCur(["bread"], "2026-10-04");
    expect([first.lines.map((l) => l.name), first.failed,
      calls.filter((c) => c.method === "POST" && c.url === "/api/shopping/periods").length]).toEqual([["eggs", "oat milk"], [], 1]);
    const sw: { url: string; account: string | null }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
      sw.push({ url, account: new Headers(init.headers).get("x-smc-account") });
      unbindAccount(); bindAccount("other-user"); return jsonRes({ periods: [] });
    }));
    await expect(addCur(["eggs"])).rejects.toBeInstanceOf(AccountChanged);
    expect(sw).toEqual([{ url: "/api/shopping/periods?start=2026-10-02&end=2026-10-02", account: TEST_USER }]);
    rebind();
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
      if (url.startsWith("/api/shopping/periods?") && !init.method) return jsonRes(cov);
      unbindAccount(); bindAccount("other-user"); return jsonRes({ line: { id: "l1", periodId: "p1", name: "eggs", revision: 1 } }, 201);
    }));
    await expect(addCur(["eggs"])).rejects.toBeInstanceOf(AccountChanged);
    rebind();
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
      if (url.startsWith("/api/shopping/periods?") && !init.method) return jsonRes(cov);
      const name = (JSON.parse(String(init.body)) as { line: { name: string } }).line.name;
      if (name === "eggs") return jsonRes({ error: "bad_request" }, 400);
      if (name === "rice") return jsonRes({ error: "shopping_unavailable" }, 503);
      throw new TypeError("Failed to fetch");
    }));
    const r = await addCur(["eggs", "rice", "oat milk"]);
    expect([r.failed, r.uncertain]).toEqual([["eggs", "rice", "oat milk"], ["rice", "oat milk"]]);
  });
  it("parses ruleMark strictly and validates ruleMark across every shopping client endpoint", async () => {
    for (const [v, exp] of [[blocked, blocked], [unknown, unknown], [undefined, null], [null, null], ["blocked", null],
      [[blocked], null], [{ verdict: "allowed", reason: "Fine." }, null], [{ verdict: "blocked" }, null],
      [{ verdict: "unknown", reason: "   " }, null], [{ verdict: "blocked", reason: 42 }, null],
      [{ verdict: "blocked", reason: "x".repeat(501) }, null]]) expect(parseRuleMark(v)).toEqual(exp);
    serveBodies({ period: { id: "p1" }, lines: [{ id: "a", name: "Peanut butter", ruleMark: blocked },
      { id: "b", name: "Granola", ruleMark: unknown }, { id: "c", name: "Rice", ruleMark: null }, { id: "d", name: "Soap" },
      { id: "e", name: "Oats", ruleMark: { verdict: "maybe", reason: 3 } }] });
    const { lines } = await getShoppingPeriod("p1");
    expect([lines.map((l) => l.ruleMark), lines.map((l) => l.name)])
      .toEqual([[blocked, unknown, null, null, null], ["Peanut butter", "Granola", "Rice", "Soap", "Oats"]]);
    serveBodies({ line: { id: "l1", periodId: "p1", name: "Peanut butter", revision: 5, ruleMark: blocked } });
    const patched = await patchShoppingLine({ id: "l1", periodId: "p1", revision: 4, ruleMark: null } as ShoppingLine,
      { name: "Peanut butter" });
    expect(patched.ruleMark).toEqual(blocked);
    serveBodies(
      { line: { id: "m1", name: "Peanut butter", ruleMark: blocked } },
      { line: { id: "m2", name: "Tahini", ruleMark: "blocked" } },
    );
    expect([(await addManualShoppingLine("p1", "Peanut butter", "r1")).ruleMark,
      (await addManualShoppingLine("p1", "Tahini", "r2")).ruleMark]).toEqual([blocked, null]);
    serveBodies({ previewId: "pv", lines: [{ id: "a", ruleMark: unknown }, { id: "b", ruleMark: { verdict: "blocked" } }] },
      { period: null, lines: [{ id: "a", ruleMark: blocked }] });
    const pv = await previewShopping({ draft: defaultShoppingDraft("2026-10-05", "UTC"), basket: [] }, null);
    expect([pv.previewId, pv.lines.map((l) => l.ruleMark), (await acceptShopping("pv", "req")).lines[0].ruleMark])
      .toEqual(["pv", [unknown, null], blocked]);
    const id = { foodRefId: "f1", catalogFoodRevisionId: 1, purchaseState: "raw", variantKey: "plain" } as const;
    serveBodies({ items: [
      { id: "i1", name: "Peanut butter", identity: id, ruleMark: blocked }, { id: "i2", name: "Rice", identity: id },
    ] });
    expect((await listPantry()).map((i) => i.ruleMark)).toEqual([blocked, null]);
    serveBodies({ item: { id: "i3", name: "Granola", identity: id, ruleMark: unknown } });
    expect((await confirmPantryForLine({ id: "l1", name: "Granola", identity: id } as ShoppingLine, 200, [])).ruleMark).toEqual(unknown);
  });
});
