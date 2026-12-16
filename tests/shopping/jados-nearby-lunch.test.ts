// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import NearbyLunchPanel, { type NearbyLunchPorts } from "@/components/shopping/NearbyLunchPanel";
import NearbyLunchResults from "@/components/shopping/NearbyLunchResults";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import {
  evaluateNearbyLunch,
  type NearbyLunchCandidate,
} from "@/lib/shopping/nearby-lunch";
import { UNAVAILABLE_CONTEXT, type ShoppingRuleContext } from "@/lib/shopping/rule-marks";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const AS_OF = "2026-12-16T12:00:00Z";

const BASE_RULES: ShoppingRuleContext = {
  profile: {
    ...EMPTY_PROFILE,
    avoid_allergens: ["peanut", "gluten"],
  },
  avoid: { refIds: new Set(), names: new Set(["peanuts"]), foodDbIds: new Set() },
  evidence: { status: "ready", preferenceFlags: [], facts: new Map() },
};

describe("Nearby lunch evaluation (JADOS 04a / A4)", () => {
  it("handles denied location gracefully by prompting for manual ZIP/neighborhood entry", () => {
    const res = evaluateNearbyLunch({
      request: {
        locationPermission: "denied",
        areaQuery: null,
        areaKind: "manual",
      },
      ruleContext: BASE_RULES,
      liveMenuFeedConnected: false,
      asOf: AS_OF,
    });

    expect(res.status).toBe("needs_manual_area");
    expect(res.locationFallbackUsed).toBe(true);
    expect(res.liveMenuFeedConnected).toBe(false);
    expect(res.notice).toMatch(/Location access is off/i);
    expect(res.eligible).toEqual([]);
  });

  it("never invents restaurant prices when no live menu feed is connected", () => {
    const candidate: NearbyLunchCandidate = {
      id: "c-1",
      venueName: "Green Bowl Kitchen",
      itemName: "Grilled salmon rice bowl",
      ingredients: ["salmon", "white rice", "cucumber", "olive oil"],
      ingredientsVerified: true,
      menuClaims: [],
      isOpen: true,
      distanceMeters: 450,
      priceUsd: 14.5, // Must be stripped when liveMenuFeedConnected is false!
      sourceLabel: "Demo venue sheet",
      menuUpdatedAt: "2026-12-14T10:00:00Z",
    };

    const res = evaluateNearbyLunch({
      request: {
        locationPermission: "denied",
        areaQuery: "94107",
        areaKind: "travel",
        areaLabel: "SF Trip",
        maxBudgetUsd: 15,
        candidates: [candidate],
      },
      ruleContext: BASE_RULES,
      liveMenuFeedConnected: false,
      asOf: AS_OF,
    });

    // When a budget cap is requested and live prices are unavailable, the item stays out of
    // `eligible` and is routed to `needsVerification` with a clear price/budget question.
    expect(res.liveMenuFeedConnected).toBe(false);
    expect(res.eligible).toEqual([]);
    expect(res.needsVerification).toHaveLength(1);
    expect(res.needsVerification[0].priceUsd).toBeNull();
    expect(res.needsVerification[0].priceStatus).toBe("unavailable");
    expect(res.needsVerification[0].withinBudget).toBeNull();
    expect(res.needsVerification[0].uncertainties.join(" ")).toMatch(/Live menu price is unavailable/i);
    expect(res.needsVerification[0].questionToAsk).toMatch(/\$15\.00/);
    expect(res.needsVerification[0].sourceAttribution).toContain("Demo venue sheet");

    // Without a budget cap, an eligible item with unavailable live price still surfaces its
    // uncertainty text directly on the rendered card in NearbyLunchResults.
    const noBudget = evaluateNearbyLunch({
      request: {
        locationPermission: "denied",
        areaQuery: "94107",
        areaKind: "travel",
        areaLabel: "SF Trip",
        candidates: [candidate],
      },
      ruleContext: BASE_RULES,
      liveMenuFeedConnected: false,
      asOf: AS_OF,
    });
    expect(noBudget.eligible).toHaveLength(1);
    expect(noBudget.eligible[0].priceUsd).toBeNull();
    render(createElement(NearbyLunchResults, { result: noBudget }));
    expect(screen.getByText("Price unavailable")).toBeTruthy();
    expect(screen.getByText(/Live menu price is unavailable\./i)).toBeTruthy();
  });

  it("keeps unverified 'gluten-free' menu claims out of eligible results, blocks D4 violations, and excludes closed/stale venues", () => {
    const candidates: NearbyLunchCandidate[] = [
      {
        id: "unverified-gf",
        venueName: "Corner Bistro",
        itemName: "Harvest grain bowl",
        ingredients: [],
        ingredientsVerified: false,
        menuClaims: ["gluten-free"],
        isOpen: true,
        distanceMeters: 300,
        priceUsd: 13.0,
        sourceLabel: "Licensed Menu Feed",
        menuUpdatedAt: "2026-12-15T09:00:00Z",
      },
      {
        id: "blocked-peanut",
        venueName: "Noodle Spot",
        itemName: "Spicy peanut tofu bowl",
        ingredients: ["tofu", "peanut sauce", "rice noodles"],
        ingredientsVerified: true,
        menuClaims: [],
        isOpen: true,
        distanceMeters: 250,
        priceUsd: 12.0,
        sourceLabel: "Licensed Menu Feed",
        menuUpdatedAt: "2026-12-15T09:00:00Z",
      },
      {
        id: "closed-venue",
        venueName: "Evening Grill",
        itemName: "Grilled chicken plate",
        ingredients: ["chicken breast", "broccoli", "olive oil"],
        ingredientsVerified: true,
        menuClaims: [],
        isOpen: false,
        distanceMeters: 500,
        priceUsd: 14.0,
        sourceLabel: "Licensed Menu Feed",
        menuUpdatedAt: "2026-12-15T09:00:00Z",
      },
      {
        id: "stale-menu",
        venueName: "Old Cafe",
        itemName: "Baked cod and potatoes",
        ingredients: ["cod", "potato", "olive oil"],
        ingredientsVerified: true,
        menuClaims: [],
        isOpen: true,
        distanceMeters: 600,
        priceUsd: 13.5,
        sourceLabel: "Licensed Menu Feed",
        menuUpdatedAt: "2026-10-01T09:00:00Z", // > 30 days old
      },
      {
        id: "verified-ok",
        venueName: "Fresh Kitchen",
        itemName: "Herb chicken and rice",
        ingredients: ["chicken breast", "white rice", "spinach", "olive oil"],
        ingredientsVerified: true,
        menuClaims: [],
        isOpen: true,
        distanceMeters: 350,
        priceUsd: 14.0,
        sourceLabel: "Licensed Menu Feed",
        menuUpdatedAt: "2026-12-15T09:00:00Z",
      },
    ];

    const res = evaluateNearbyLunch({
      request: {
        locationPermission: "manual",
        areaQuery: "94107",
        areaKind: "home",
        maxBudgetUsd: 15,
        candidates,
      },
      ruleContext: BASE_RULES,
      liveMenuFeedConnected: true,
      asOf: AS_OF,
    });

    expect(res.eligible.map((item) => item.id)).toEqual(["verified-ok"]);
    expect(res.eligible[0].priceUsd).toBe(14);
    expect(res.eligible[0].withinBudget).toBe(true);

    // Unverified "gluten-free" claim and stale menu stay out of eligible and get questions to ask.
    expect(res.needsVerification.map((item) => item.id)).toEqual(["unverified-gf", "stale-menu"]);
    expect(res.needsVerification[0].uncertainties.join(" ")).toContain("gluten-free");
    expect(res.needsVerification[0].questionToAsk).toMatch(/Ask Corner Bistro/i);

    // Peanut dish is D4-blocked; closed venue is excluded.
    expect(res.excluded.map((item) => ({ id: item.id, status: item.status }))).toEqual([
      { id: "blocked-peanut", status: "blocked" },
      { id: "closed-venue", status: "unavailable" },
    ]);
  });

  it("fails closed to needsVerification when D4 rule context could not be read", () => {
    const candidate: NearbyLunchCandidate = {
      id: "c-safe-looking",
      venueName: "Fresh Kitchen",
      itemName: "Herb chicken and rice",
      ingredients: ["chicken breast", "white rice"],
      ingredientsVerified: true,
      menuClaims: [],
      isOpen: true,
      distanceMeters: 200,
      priceUsd: 12,
      sourceLabel: "Licensed Menu Feed",
      menuUpdatedAt: "2026-12-15T09:00:00Z",
    };

    const res = evaluateNearbyLunch({
      request: {
        locationPermission: "manual",
        areaQuery: "94107",
        areaKind: "home",
        candidates: [candidate],
      },
      ruleContext: UNAVAILABLE_CONTEXT,
      liveMenuFeedConnected: true,
      asOf: AS_OF,
    });

    expect(res.eligible).toEqual([]);
    expect(res.needsVerification).toHaveLength(1);
    expect(res.needsVerification[0].ruleMark?.verdict).toBe("unknown");
  });
});

describe("NearbyLunchPanel component", () => {
  it("supports denied location manual fallback, independent home/travel area save & erase, and renders honest fallback", async () => {
    const saved: Array<{
      id: string;
      userId: string;
      kind: "home" | "travel";
      label: string;
      query: string;
      lat: null;
      lng: null;
      createdAt: string;
      updatedAt: string;
    }> = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        userId: "u1",
        kind: "home",
        label: "Home 94107",
        query: "94107",
        lat: null,
        lng: null,
        createdAt: AS_OF,
        updatedAt: AS_OF,
      },
    ];

    const ports: NearbyLunchPorts = {
      listAreas: vi.fn(async () => [...saved]),
      saveArea: vi.fn(async (draft) => ({
        id: "22222222-2222-4222-8222-222222222222",
        userId: "u1",
        kind: draft.kind,
        label: draft.label,
        query: draft.query,
        lat: null,
        lng: null,
        createdAt: AS_OF,
        updatedAt: AS_OF,
      })),
      deleteArea: vi.fn(async () => {}),
      searchLunch: vi.fn(async (req) =>
        evaluateNearbyLunch({
          request: req,
          ruleContext: BASE_RULES,
          liveMenuFeedConnected: false,
          asOf: AS_OF,
        }),
      ),
    };

    render(createElement(NearbyLunchPanel, { ports, initialLocationDenied: true }));

    expect(screen.getByText("Location access is off.")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Home 94107" })).toBeTruthy();

    // Enter a temporary travel ZIP and save it independently of home.
    fireEvent.change(screen.getByLabelText("ZIP code or neighborhood"), { target: { value: "80202" } });
    fireEvent.change(screen.getByLabelText("Area label (optional, when saving)"), { target: { value: "Denver trip" } });
    fireEvent.click(screen.getByRole("button", { name: "Save travel area" }));

    expect(await screen.findByRole("button", { name: "Denver trip" })).toBeTruthy();
    expect(ports.saveArea).toHaveBeenCalledWith({
      kind: "travel",
      label: "Denver trip",
      query: "80202",
    });

    // Search nearby lunch -> honest no-live-feed fallback with source attribution.
    fireEvent.click(screen.getByRole("button", { name: "Check nearby lunch" }));
    expect(await screen.findByText(/will not invent restaurant prices/i)).toBeTruthy();
    expect(screen.getByText(/No live restaurant menu feed connected/i)).toBeTruthy();

    // Erase temporary travel areas independently without touching Home 94107.
    fireEvent.click(screen.getByRole("button", { name: "Erase travel areas" }));
    await waitFor(() => expect(ports.deleteArea).toHaveBeenCalledWith({ kind: "travel" }));
    expect(screen.queryByRole("button", { name: "Denver trip" })).toBeNull();
    expect(screen.getByRole("button", { name: "Home 94107" })).toBeTruthy();
  });
});
