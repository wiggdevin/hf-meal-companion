import { beforeEach, describe, expect, it, vi } from "vitest";
import { SCAN_FORMATS, ScanUnavailable, offlineMatch, scanGtin, scanRulesStamp, toCachedRevision } from "@/lib/barcode/client";
import type { CachedRevision } from "@/lib/db/catalog-cache";
import { foodMembershipEpoch, foodRulesEpoch, noteFoodRulesChanged, noteFoodStatuses, noteRulesToken, recipeVerdictEpoch } from "@/lib/foods/rules-epoch";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { BASE_MATCH, GTIN, jsonRes, mockFetch, NOW_ISO, REF_ID } from "./_helpers";

beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); });
const RESOLVED = { status: "resolved" as const, gtin14: GTIN, cached: true, match: BASE_MATCH };
const scan = (fetchImpl: typeof fetch, gtin = GTIN) => scanGtin({ gtin }, { fetchImpl });

describe("scanGtin", () => {
  it("posts the request and returns the response body", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonRes(RESOLVED));
    expect(await scan(fetchImpl as unknown as typeof fetch)).toEqual(RESOLVED);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect([url, init.method, JSON.parse(init.body as string)]).toEqual(["/api/foods/barcode", "POST", { gtin: GTIN }]);
  });

  it("throws ScanUnavailable with Retry-After on 429, on 503/500/404, and on network error", async () => {
    await expect(scan(mockFetch(jsonRes({ error: "rate_limited", message: "slow down" }, 429, { "retry-after": "60" }))))
      .rejects.toMatchObject({ gtin14: GTIN, retryAfterMs: 60_000 });
    for (const status of [503, 500, 404]) {
      await expect(scan(mockFetch(jsonRes({ error: "upstream_unavailable" }, status)))).rejects.toBeInstanceOf(ScanUnavailable);
    }
    await expect(scan(vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) as unknown as typeof fetch))
      .rejects.toBeInstanceOf(ScanUnavailable);
  });

  it("propagates 400 as BarcodeRejected", async () => {
    await expect(scan(mockFetch(jsonRes({ error: "invalid_gtin" }, 400)), "abc")).rejects.toMatchObject({ name: "BarcodeRejected" });
  });
});

describe("toCachedRevision, offlineMatch & SCAN_FORMATS", () => {
  const CACHED: CachedRevision = toCachedRevision(BASE_MATCH, GTIN, Date.parse(NOW_ISO));
  const allowedRow = () => toCachedRevision({ ...BASE_MATCH, policy: { verdict: "allowed" } }, GTIN);

  it("flattens to CachedRevision and rebuilds match preserving verdict and null micros", () => {
    expect(CACHED).toEqual({
      revision_id: 34, catalog_food_id: 12, description: "Apple & blueberry pouch",
      brand: "Ella's Kitchen", source: "off", version_label: "Data from Open Food Facts (ODbL)",
      per_100g: { energy_kcal: 60, iron: null }, ingredients_text: "Apple juice concentrate",
      portions: [{ id: 5, description: "1 pouch (90 g)", gramWeight: 90, isDefault: true }],
      gtin14: GTIN, food_ref_id: REF_ID, allergen_tags: ["apple"],
      policy: { verdict: "blocked", reason: "allergen:apple" },
      rules_epoch: foodRulesEpoch(), membership_epoch: foodMembershipEpoch(), verdict_epoch: recipeVerdictEpoch(), cached_at: NOW_ISO,
    });
    expect(CACHED.per_100g.iron).toBeNull();
    expect(offlineMatch(CACHED)).toEqual(BASE_MATCH);
    expect(offlineMatch(CACHED)?.per100g.iron).toBeNull();
  });

  it("returns null without food_ref_id and falls back to unverified on legacy rows", () => {
    const { food_ref_id: _f, ...without } = CACHED;
    expect([offlineMatch(without as CachedRevision), offlineMatch({ ...CACHED, food_ref_id: "" })]).toEqual([null, null]);
    const { allergen_tags: _a, policy: _p, ...legacy } = CACHED;
    const match = offlineMatch(legacy as CachedRevision);
    expect([match?.allergenTags, match?.policy]).toEqual([[], { verdict: "unverified" }]);
  });

  it("invalidates allowed verdicts on rules/membership/mid-flight change but keeps blocked", () => {
    const allowed = allowedRow();
    const blocked = toCachedRevision(BASE_MATCH, GTIN);
    expect(allowed.rules_epoch).toBe(foodRulesEpoch());
    expect(offlineMatch(allowed)?.policy).toEqual({ verdict: "allowed" });
    noteFoodRulesChanged();
    expect(offlineMatch(allowed)?.policy).toEqual({ verdict: "unverified" });
    expect(offlineMatch({ ...allowed, rules_epoch: undefined })?.policy).toEqual({ verdict: "unverified" });
    expect(offlineMatch({ ...allowedRow(), verdict_epoch: undefined })?.policy).toEqual({ verdict: "unverified" });
    expect(offlineMatch(blocked)?.policy).toEqual({ verdict: "blocked", reason: "allergen:apple" });

    const fresh = allowedRow();
    noteFoodStatuses({ granola: { status: "eats" } }, { granola: { status: "eats" } });
    expect(offlineMatch(fresh)?.policy).toEqual({ verdict: "allowed" });
    noteFoodStatuses({ granola: { status: "eats" } }, { granola: { status: "avoid" } });
    expect(offlineMatch(fresh)?.policy).toEqual({ verdict: "unverified" });
    expect(offlineMatch({ ...fresh, membership_epoch: undefined, rules_epoch: foodRulesEpoch() })?.policy)
      .toEqual({ verdict: "unverified" });

    const stamp = scanRulesStamp();
    noteFoodRulesChanged();
    const mid = toCachedRevision({ ...BASE_MATCH, policy: { verdict: "allowed" } }, GTIN, Date.now(), stamp);
    expect(offlineMatch(mid)?.policy).toEqual({ verdict: "unverified" });
  });

  it("is not verified offline once the phone has heard of rules that changed on another device", () => {
    const token = { rulesVersion: 7, evidenceVersion: 3 };
    noteRulesToken(token, TEST_USER);
    const allowed = allowedRow(), blocked = toCachedRevision(BASE_MATCH, GTIN);
    noteRulesToken(token, TEST_USER);
    expect(offlineMatch(allowed)?.policy).toEqual({ verdict: "allowed" });
    noteRulesToken({ ...token, rulesVersion: 8 }, TEST_USER);
    expect(offlineMatch(allowed)?.policy).toEqual({ verdict: "unverified" });
    expect(offlineMatch(blocked)?.policy).toEqual({ verdict: "blocked", reason: "allergen:apple" });
  });

  it("lists the six grocery package symbologies", () => {
    expect(SCAN_FORMATS).toEqual(["EAN-8", "UPC-A", "UPC-E", "EAN-13", "ITF", "Code128"]);
  });
});
