import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AccountChanged, bindAccount, unbindAccount } from "@/lib/device/account";
import { DeadlineExceeded } from "@/lib/fetch-with-deadline";
import { favorTasteKey } from "@/lib/foods/favor-client";
import { failingFetch, jsonFetch, OTHER_USER, sentRequest, USER_ID } from "./_client_helpers";

beforeEach(() => { bindAccount(USER_ID); });
afterEach(() => { unbindAccount(); });

describe("favorTasteKey", () => {
  it("posts { key } with local date and treats non-JSON 200 as favored", async () => {
    const f = jsonFetch(200, { favored: true, refs: 2, skippedAvoid: 0, rulesRevision: 4 });
    expect(await favorTasteKey("u:oats", { fetchImpl: f })).toEqual({ status: "favored", rulesRevision: 4 });
    const req = sentRequest(f);
    expect(req.url).toMatch(/^\/api\/foods\/favor\?date=\d{4}-\d{2}-\d{2}$/);
    expect([req.init.method, req.body]).toEqual(["POST", { key: "u:oats" }]);
    const raw = (async () => new Response("not json", { status: 200 })) as unknown as typeof fetch;
    expect(await favorTasteKey("u:oats", { fetchImpl: raw })).toEqual({ status: "favored", rulesRevision: null });
  });
  it.each([
    [404, { error: "unknown_key" }, "gone"], [409, { error: "rule_review_required" }, "rule_review"],
    [409, { error: "rules_changed", rulesVersion: 9 }, "changed"], [409, { error: "membership_changed" }, "changed"],
    [422, { error: "nothing_to_favor" }, "blocked"], [429, { error: "rate_limited" }, "busy"],
    [400, { error: "bad_request" }, "failed"], [401, { error: "unauthorized" }, "failed"],
    [413, { error: "too_large" }, "failed"], [503, { error: "admission_unavailable" }, "failed"],
    [409, { error: "something_else" }, "failed"], [404, { error: "not_found" }, "failed"],
  ])("maps %i %j to %s", async (status, body, expected) => {
    expect((await favorTasteKey("u:oats", { fetchImpl: jsonFetch(status, body) })).status).toBe(expected);
  });
  it("fails on timeout/network error and throws on mid-flight account switch", async () => {
    for (const err of [new DeadlineExceeded("commit", 10_000), new TypeError("Failed to fetch")]) {
      expect(await favorTasteKey("u:oats", { fetchImpl: failingFetch(err) })).toEqual({ status: "failed" });
    }
    const swap = (async () => {
      unbindAccount(); bindAccount(OTHER_USER);
      return new Response(JSON.stringify({ favored: true, refs: 1, skippedAvoid: 0, rulesRevision: 1 }), { status: 200 });
    }) as unknown as typeof fetch;
    await expect(favorTasteKey("u:oats", { fetchImpl: swap })).rejects.toBeInstanceOf(AccountChanged);
  });
});
