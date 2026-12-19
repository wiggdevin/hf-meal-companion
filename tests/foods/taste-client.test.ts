import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { DeadlineExceeded } from "@/lib/fetch-with-deadline";
import { loadTaste, TASTE_RULE_REVIEW_COPY, type TasteRow } from "@/lib/foods/taste-client";
import { failingFetch, jsonFetch, USER_ID } from "./_client_helpers";

const PROV = { match: "universe" as const, estimated: false, sources: { log: 1, recipe: 0, tick: 0, mixed_dish: 0 },
  collapsed: 0, choices: { swap_pick: 0, plan_add: 0, shopping_manual: 0 } };
const row = (over: Partial<TasteRow> = {}): TasteRow => ({
  key: "u:oats", name: "Oats", days180: 5, lastOn: "2026-10-03", favored: false, favorable: false,
  h: 1.25, q: 0, provenance: PROV, ...over,
});
beforeEach(() => { bindAccount(USER_ID); });
afterEach(() => { unbindAccount(); });

describe("loadTaste", () => {
  it("reads valid rows, drops malformed items, handles favorable, and maps rule_review", async () => {
    const g1 = row({ key: "u:oats", name: "Oats" }); const g2 = row({ key: "u:rice", name: "Rice", h: 0.5 });
    const { favorable: _omit, ...older } = row({ key: "u:old", name: "Old" });
    expect(await loadTaste({ fetchImpl: jsonFetch(200, { version: "taste-1", asOf: "2026-10-06", windowDays: 180,
      m: 1, episodes: 2, rulesRevision: 3, items: [g1, g2] }) })).toEqual({ status: "ok", items: [g1, g2] });
    expect(await loadTaste({ fetchImpl: jsonFetch(200, { version: "taste-1", items: [
      g1, { ...row({ key: "u:bad-days" }), days180: "five" }, { ...row({ key: "u:bad-date" }), lastOn: "not-a-date" },
      { ...row({ key: "u:bad-match" }), provenance: { ...PROV, match: "other" } },
      { ...row({ key: "u:bad-sources" }), provenance: { ...PROV, sources: { log: 1 } } }, { name: "No key" }, g2,
    ] }) })).toEqual({ status: "ok", items: [g1, g2] });
    const fav = await loadTaste({ fetchImpl: jsonFetch(200, { version: "taste-1", items: [
      row({ key: "u:yes", name: "Yes", favorable: true }), older, { ...row({ key: "u:bad" }), favorable: "yes" },
    ] }) });
    expect(fav.status === "ok" ? fav.items.map((i) => [i.key, i.favorable]) : [])
      .toEqual([["u:yes", true], ["u:old", false]]);
    expect(await loadTaste({ fetchImpl: jsonFetch(409, { error: "rule_review_required", message: "server" }) }))
      .toEqual({ status: "rule_review", message: TASTE_RULE_REVIEW_COPY });
  });
  it.each([
    ["wrong version", () => jsonFetch(200, { version: "taste-2", items: [row()] })],
    ["missing items", () => jsonFetch(200, { version: "taste-1" })],
    ["other 409", () => jsonFetch(409, { error: "account_mismatch" })],
    ["401", () => jsonFetch(401, { error: "unauthorized" })],
    ["500", () => jsonFetch(500, { error: "internal" })],
    ["timeout", () => failingFetch(new DeadlineExceeded("search", 6_000))],
    ["unbound", () => { unbindAccount(); return jsonFetch(200, { version: "taste-1", items: [row()] }); }],
  ])("answers unavailable on %s", async (_l, mk) => {
    expect(await loadTaste({ fetchImpl: mk() })).toEqual({ status: "unavailable" });
  });
});
