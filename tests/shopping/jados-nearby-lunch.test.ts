import { describe, expect, it } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { evaluateNearbyLunch, type NearbyLunchCandidate } from "@/lib/shopping/nearby-lunch";
import { UNAVAILABLE_CONTEXT } from "@/lib/shopping/rule-marks";
import { emptyRuleCtx } from "./_s1_fixtures";

const AS_OF = "2026-12-16T12:00:00Z";
const BASE_RULES = emptyRuleCtx({
  profile: { ...EMPTY_PROFILE, avoid_allergens: ["peanut", "gluten"] },
  avoid: { refIds: new Set(), names: new Set(["peanuts"]), foodDbIds: new Set() },
});
const lunch = (id: string, over: Partial<NearbyLunchCandidate> = {}): NearbyLunchCandidate => ({
  id, venueName: "Fresh Kitchen", itemName: "Herb chicken and rice",
  ingredients: ["chicken breast", "white rice", "spinach", "olive oil"],
  ingredientsVerified: true, menuClaims: [], isOpen: true, distanceMeters: 350,
  priceUsd: 14, sourceLabel: "Licensed Menu Feed", menuUpdatedAt: "2026-12-15T09:00:00Z", ...over,
});
const evalLunch = (
  request: Parameters<typeof evaluateNearbyLunch>[0]["request"],
  liveMenuFeedConnected = true, ruleContext = BASE_RULES,
) => evaluateNearbyLunch({ request, ruleContext, liveMenuFeedConnected, asOf: AS_OF });

describe("Nearby lunch evaluation (JADOS 04a / A4)", () => {
  it("handles denied location, strips demo prices offline, checks D4/claims/closed/stale, and fails closed", () => {
    const denied = evalLunch({ locationPermission: "denied", areaQuery: null, areaKind: "manual" }, false);
    expect(denied).toMatchObject({
      status: "needs_manual_area", locationFallbackUsed: true, liveMenuFeedConnected: false, eligible: [],
    });
    expect(denied.notice).toMatch(/Location access is off/i);

    const demo = lunch("c-1", {
      venueName: "Green Bowl Kitchen", itemName: "Grilled salmon rice bowl",
      ingredients: ["salmon", "white rice", "cucumber", "olive oil"], distanceMeters: 450,
      priceUsd: 14.5, sourceLabel: "Demo venue sheet", menuUpdatedAt: "2026-12-14T10:00:00Z",
    });
    const baseReq = {
      locationPermission: "denied" as const, areaQuery: "94107", areaKind: "travel" as const,
      areaLabel: "SF Trip", candidates: [demo],
    };
    const capped = evalLunch({ ...baseReq, maxBudgetUsd: 15 }, false);
    expect(capped).toMatchObject({ liveMenuFeedConnected: false, eligible: [] });
    expect(capped.needsVerification[0])
      .toMatchObject({ priceUsd: null, priceStatus: "unavailable", withinBudget: null });
    expect(capped.needsVerification[0].uncertainties.join(" ")).toMatch(/Live menu price is unavailable/i);
    expect(capped.needsVerification[0].questionToAsk).toMatch(/\$15\.00/);
    expect(capped.needsVerification[0].sourceAttribution).toContain("Demo venue sheet");

    const noBudget = evalLunch(baseReq, false);
    expect([noBudget.eligible.length, noBudget.eligible[0].priceUsd, noBudget.eligible[0].priceStatus]).toEqual([1, null, "unavailable"]);

    const candidates = [
      lunch("unverified-gf", { venueName: "Corner Bistro", itemName: "Harvest grain bowl",
        ingredients: [], ingredientsVerified: false, menuClaims: ["gluten-free"], distanceMeters: 300, priceUsd: 13 }),
      lunch("blocked-peanut", { venueName: "Noodle Spot", itemName: "Spicy peanut tofu bowl",
        ingredients: ["tofu", "peanut sauce", "rice noodles"], distanceMeters: 250, priceUsd: 12 }),
      lunch("closed-venue", { venueName: "Evening Grill", itemName: "Grilled chicken plate",
        ingredients: ["chicken breast", "broccoli", "olive oil"], isOpen: false, distanceMeters: 500 }),
      lunch("stale-menu", { venueName: "Old Cafe", itemName: "Baked cod and potatoes",
        ingredients: ["cod", "potato", "olive oil"], distanceMeters: 600, priceUsd: 13.5,
        menuUpdatedAt: "2026-10-01T09:00:00Z" }),
      lunch("verified-ok"),
    ];
    const res = evalLunch({ locationPermission: "manual", areaQuery: "94107", areaKind: "home", maxBudgetUsd: 15, candidates });
    expect(res.eligible.map((i) => [i.id, i.priceUsd, i.withinBudget])).toEqual([["verified-ok", 14, true]]);
    expect(res.needsVerification.map((i) => i.id)).toEqual(["unverified-gf", "stale-menu"]);
    expect(res.needsVerification[0].uncertainties.join(" ")).toContain("gluten-free");
    expect(res.needsVerification[0].questionToAsk).toMatch(/Ask Corner Bistro/i);
    expect(res.excluded.map((i) => ({ id: i.id, status: i.status }))).toEqual([
      { id: "blocked-peanut", status: "blocked" }, { id: "closed-venue", status: "unavailable" },
    ]);
    const unreadable = evalLunch({
      locationPermission: "manual", areaQuery: "94107", areaKind: "home",
      candidates: [lunch("c-safe", { ingredients: ["chicken breast", "white rice"], distanceMeters: 200, priceUsd: 12 })],
    }, true, UNAVAILABLE_CONTEXT);
    expect([unreadable.eligible, unreadable.needsVerification[0].ruleMark?.verdict]).toEqual([[], "unknown"]);
  });
});
