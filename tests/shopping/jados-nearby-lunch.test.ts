// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import NearbyLunchPanel, { type NearbyLunchPorts } from "@/components/shopping/NearbyLunchPanel";
import NearbyLunchResults from "@/components/shopping/NearbyLunchResults";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { evaluateNearbyLunch, type NearbyLunchCandidate } from "@/lib/shopping/nearby-lunch";
import { UNAVAILABLE_CONTEXT } from "@/lib/shopping/rule-marks";
import { emptyRuleCtx } from "./_s1_fixtures";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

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

describe("Nearby lunch evaluation & NearbyLunchPanel (JADOS 04a / A4)", () => {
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
    expect([noBudget.eligible.length, noBudget.eligible[0].priceUsd]).toEqual([1, null]);
    render(createElement(NearbyLunchResults, { result: noBudget }));
    expect([screen.getByText("Price unavailable"), screen.getByText(/Live menu price is unavailable\./i)]).toBeTruthy();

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

  it("saves one area when the first answer is lost, and a new one after that", async () => {
    const rows = new Map<string, Awaited<ReturnType<NearbyLunchPorts["saveArea"]>>>(); let lost = true;
    const ports: NearbyLunchPorts = {
      listAreas: async () => [], deleteArea: async () => {}, searchLunch: async (req) => evalLunch(req, false),
      saveArea: async (d) => {
        const row = { id: d.id ?? `new-${rows.size}`, userId: "u1", kind: d.kind, label: d.label, query: d.query, lat: null, lng: null, createdAt: AS_OF, updatedAt: AS_OF };
        rows.set(row.id, row); if (lost) { lost = false; throw new TypeError("Failed to fetch"); }
        return row;
      },
    };
    render(createElement(NearbyLunchPanel, { ports, initialLocationDenied: true }));
    const save = async (query: string) => {
      fireEvent.change(screen.getByLabelText("ZIP code or neighborhood"), { target: { value: query } });
      fireEvent.click(screen.getByRole("button", { name: "Save travel area" }));
    };
    await save("80202"); await screen.findByRole("alert");
    await save("80202"); await screen.findByRole("button", { name: "Travel (80202)" });
    expect([...rows.values()].map((r) => r.query)).toEqual(["80202"]);
    await save("80301"); await screen.findByRole("button", { name: "Travel (80301)" });
    expect([...rows.values()].map((r) => r.query)).toEqual(["80202", "80301"]);
    // Another area is not a retry: it must not replace the one whose answer was lost.
    lost = true; await save("10001"); await screen.findByRole("alert");
    await save("60601"); await screen.findByRole("button", { name: "Travel (60601)" });
    await save("10001"); await screen.findByRole("button", { name: "Travel (10001)" });
    expect([...rows.values()].map((r) => r.query)).toEqual(["80202", "80301", "10001", "60601"]);
    // The next save of the same area is a new one.
    await save("10001"); await waitFor(() => expect([...rows.values()].map((r) => r.query)).toEqual(["80202", "80301", "10001", "60601", "10001"]));
  });

  it("supports denied location manual fallback, independent home/travel area save & erase, and renders honest fallback", async () => {
    const area = (id: string, kind: "home" | "travel", label: string, query: string) => ({
      id, userId: "u1", kind, label, query, lat: null, lng: null, createdAt: AS_OF, updatedAt: AS_OF,
    });
    const ports: NearbyLunchPorts = {
      listAreas: vi.fn(async () => [area("11111111-1111-4111-8111-111111111111", "home", "Home 94107", "94107")]),
      saveArea: vi.fn(async (d) => area("22222222-2222-4222-8222-222222222222", d.kind, d.label, d.query)),
      deleteArea: vi.fn(async () => {}), searchLunch: vi.fn(async (req) => evalLunch(req, false)),
    };
    render(createElement(NearbyLunchPanel, { ports, initialLocationDenied: true }));
    expect(screen.getByText("Location access is off.")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Home 94107" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("ZIP code or neighborhood"), { target: { value: "80202" } });
    fireEvent.change(screen.getByLabelText("Area label (optional, when saving)"), { target: { value: "Denver trip" } });
    fireEvent.click(screen.getByRole("button", { name: "Save travel area" }));
    expect(await screen.findByRole("button", { name: "Denver trip" })).toBeTruthy();
    expect(ports.saveArea).toHaveBeenCalledWith({ id: expect.any(String), kind: "travel", label: "Denver trip", query: "80202" });

    fireEvent.click(screen.getByRole("button", { name: "Check nearby lunch" }));
    expect(await screen.findByText(/will not invent restaurant prices/i)).toBeTruthy();
    expect(screen.getByText(/No live restaurant menu feed connected/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Erase travel areas" }));
    await waitFor(() => expect(ports.deleteArea).toHaveBeenCalledWith({ kind: "travel" }));
    expect([screen.queryByRole("button", { name: "Denver trip" }), Boolean(screen.getByRole("button", { name: "Home 94107" }))])
      .toEqual([null, true]);
  });
});
