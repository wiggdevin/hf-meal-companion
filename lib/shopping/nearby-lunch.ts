/**
 * Nearby lunch evaluation & honest fallback (JADOS 04a / A4). Pure and I/O free.
 *
 * Rules enforced deterministically:
 *  - Denied location degrades gracefully to manual ZIP / neighborhood / city entry.
 *  - Every candidate meal is checked against the account's current D4 food rules (`shoppingRuleMark`).
 *  - Unverified ingredients (even if the menu claims "gluten-free" or "allergen-free") are NEVER
 *    admitted as eligible dietary recommendations; uncertainty and a question to ask the venue
 *    are surfaced explicitly.
 *  - Closed venues and outdated menus (> 30 days) are excluded from eligible results with reasons.
 *  - When no live menu feed is connected, prices are NEVER invented (`priceUsd: null`,
 *    `priceStatus: "unavailable"`).
 *  - Visible source attribution is attached to every option and response.
 */
import { z } from "zod";
import {
  shoppingRuleMark,
  type MarkableItem,
  type ShoppingRuleContext,
} from "@/lib/shopping/rule-marks";
import type { RuleMark } from "@/lib/types";

export const MENU_STALE_AFTER_DAYS = 30;

export const nearbyLunchCandidateSchema = z.object({
  id: z.string().trim().min(1).max(120),
  venueName: z.string().trim().min(1).max(160),
  itemName: z.string().trim().min(1).max(160),
  ingredients: z.array(z.string().trim().min(1).max(120)).max(40).default([]),
  ingredientsVerified: z.boolean().default(false),
  menuClaims: z.array(z.string().trim().min(1).max(80)).max(12).default([]),
  isOpen: z.boolean().nullable().default(null),
  distanceMeters: z.number().nonnegative().max(100_000).nullable().default(null),
  /** Only honored when `liveMenuFeedConnected` is true; otherwise stripped to null. */
  priceUsd: z.number().positive().max(10_000).nullable().default(null),
  sourceLabel: z.string().trim().min(1).max(120),
  menuUpdatedAt: z.string().trim().max(40).nullable().default(null),
});

export type NearbyLunchCandidate = z.infer<typeof nearbyLunchCandidateSchema>;

export const nearbyLunchRequestSchema = z
  .object({
    locationPermission: z.enum(["granted", "denied", "prompt", "manual"]).default("manual"),
    areaQuery: z.string().trim().max(160).nullable().optional(),
    areaKind: z.enum(["home", "travel", "manual"]).default("manual"),
    areaLabel: z.string().trim().max(120).nullable().optional(),
    lat: z.number().finite().min(-90).max(90).nullable().optional(),
    lng: z.number().finite().min(-180).max(180).nullable().optional(),
    maxBudgetUsd: z.number().positive().max(1000).nullable().optional(),
    candidates: z.array(nearbyLunchCandidateSchema).max(40).optional(),
  })
  .strict()
  .refine(
    (row) => (row.lat == null) === (row.lng == null),
    "Latitude and longitude must both be provided or both omitted.",
  );

export type NearbyLunchRequest = z.infer<typeof nearbyLunchRequestSchema>;

export type NearbyLunchOptionStatus = "eligible" | "unverified" | "blocked" | "unavailable";

export type EvaluatedLunchOption = {
  id: string;
  venueName: string;
  itemName: string;
  status: NearbyLunchOptionStatus;
  distanceMeters: number | null;
  priceUsd: number | null;
  priceStatus: "verified" | "unavailable";
  withinBudget: boolean | null;
  matchedConstraints: string[];
  uncertainties: string[];
  blockedReason: string | null;
  questionToAsk: string | null;
  sourceAttribution: string;
  menuUpdatedAt: string | null;
  ruleMark: RuleMark | null;
};

export type NearbyLunchResponse = {
  status: "ready" | "needs_manual_area" | "fallback_no_live_feed";
  locationFallbackUsed: boolean;
  areaUsed: {
    kind: "home" | "travel" | "manual";
    label: string;
    query: string | null;
  } | null;
  maxBudgetUsd: number | null;
  liveMenuFeedConnected: boolean;
  sourceAttribution: string;
  notice: string;
  eligible: EvaluatedLunchOption[];
  needsVerification: EvaluatedLunchOption[];
  excluded: EvaluatedLunchOption[];
};

const BARE_DATE = /^\d{4}-\d{2}-\d{2}/;

function menuAgeDays(menuUpdatedAt: string | null, asOfIso: string): number | null {
  if (!menuUpdatedAt) return null;
  const updatedDay = BARE_DATE.exec(menuUpdatedAt)?.[0];
  const asOfDay = BARE_DATE.exec(asOfIso)?.[0];
  if (!updatedDay || !asOfDay) return null;
  const diff = (Date.parse(`${asOfDay}T00:00:00Z`) - Date.parse(`${updatedDay}T00:00:00Z`)) / 86_400_000;
  return Number.isFinite(diff) ? Math.max(0, Math.round(diff)) : null;
}

/** Builds a MarkableItem representing a restaurant dish + its listed ingredients for D4 checks. */
export function lunchCandidateToMarkable(candidate: NearbyLunchCandidate): MarkableItem {
  return {
    name: candidate.itemName,
    identity: null,
    sources: candidate.ingredients.map((ingredientName) => ({ ingredientName })),
  };
}

/**
 * Evaluates a nearby lunch request against the account's current D4 rules and live-feed status.
 * Never fabricates prices when `liveMenuFeedConnected` is false.
 */
export function evaluateNearbyLunch(input: {
  request: NearbyLunchRequest;
  ruleContext: ShoppingRuleContext;
  liveMenuFeedConnected: boolean;
  asOf?: string;
}): NearbyLunchResponse {
  const { request, ruleContext, liveMenuFeedConnected } = input;
  const asOf = input.asOf ?? new Date().toISOString();
  const areaQuery = request.areaQuery?.trim() || null;
  const hasCoords = request.lat != null && request.lng != null;
  const maxBudgetUsd = request.maxBudgetUsd ?? null;

  const locationFallbackUsed = request.locationPermission === "denied" || request.locationPermission === "manual";

  // Denied (or unprovided) location with no manual area: ask gracefully for ZIP/neighborhood.
  if (!areaQuery && !hasCoords) {
    return {
      status: "needs_manual_area",
      locationFallbackUsed: true,
      areaUsed: null,
      maxBudgetUsd,
      liveMenuFeedConnected,
      sourceAttribution: liveMenuFeedConnected
        ? "Licensed menu partner"
        : "No live restaurant menu feed connected",
      notice:
        request.locationPermission === "denied"
          ? "Location access is off. Enter a ZIP code, neighborhood, or saved area to check nearby lunch options."
          : "Enter a ZIP code, neighborhood, or choose a saved home/travel area to search.",
      eligible: [],
      needsVerification: [],
      excluded: [],
    };
  }

  const areaUsed = {
    kind: request.areaKind,
    label: request.areaLabel?.trim() || areaQuery || "Selected area",
    query: areaQuery,
  };

  const candidates = request.candidates ?? [];
  if (candidates.length === 0) {
    return {
      status: liveMenuFeedConnected ? "ready" : "fallback_no_live_feed",
      locationFallbackUsed,
      areaUsed,
      maxBudgetUsd,
      liveMenuFeedConnected,
      sourceAttribution: liveMenuFeedConnected
        ? "Licensed menu partner (0 matching venues)"
        : "No live restaurant menu feed connected (prices not invented)",
      notice: liveMenuFeedConnected
        ? `No nearby lunch menus matched in ${areaUsed.label}. Try another area or cook from your pantry.`
        : `Live restaurant menus and prices are not connected for ${areaUsed.label} yet. JADOS will not invent restaurant prices — check your pantry or cook a planned meal instead.`,
      eligible: [],
      needsVerification: [],
      excluded: [],
    };
  }

  const eligible: EvaluatedLunchOption[] = [];
  const needsVerification: EvaluatedLunchOption[] = [];
  const excluded: EvaluatedLunchOption[] = [];

  for (const candidate of candidates) {
    const markable = lunchCandidateToMarkable(candidate);
    const ruleMark = shoppingRuleMark(markable, ruleContext);
    const matchedConstraints: string[] = [];
    const uncertainties: string[] = [];

    // Price honesty: never expose or invent prices unless a live menu feed is connected.
    const priceUsd = liveMenuFeedConnected && candidate.priceUsd !== null ? candidate.priceUsd : null;
    const priceStatus: "verified" | "unavailable" = priceUsd !== null ? "verified" : "unavailable";
    let withinBudget: boolean | null = null;
    if (maxBudgetUsd !== null) {
      if (priceUsd !== null) {
        withinBudget = priceUsd <= maxBudgetUsd;
        if (withinBudget) {
          matchedConstraints.push(`Within $${maxBudgetUsd.toFixed(2)} budget`);
        } else {
          uncertainties.push(`Listed at $${priceUsd.toFixed(2)}, above your $${maxBudgetUsd.toFixed(2)} budget.`);
        }
      } else {
        uncertainties.push("Live menu price is unavailable; budget cannot be confirmed.");
      }
    } else if (priceUsd === null) {
      uncertainties.push("Live menu price is unavailable.");
    }

    const ageDays = menuAgeDays(candidate.menuUpdatedAt, asOf);
    const menuStale = ageDays === null || ageDays > MENU_STALE_AFTER_DAYS;
    if (ageDays === null) {
      uncertainties.push("Menu date is missing; ingredients and pricing may be outdated.");
    } else if (ageDays > MENU_STALE_AFTER_DAYS) {
      uncertainties.push(`Menu was last updated ${ageDays} days ago (over ${MENU_STALE_AFTER_DAYS} days old).`);
    }

    const missingIngredients = !candidate.ingredientsVerified || candidate.ingredients.length === 0;
    if (missingIngredients) {
      const claimNote = candidate.menuClaims.length > 0
        ? ` Menu claims (${candidate.menuClaims.join(", ")}) are unverified without reliable ingredient and preparation evidence.`
        : "";
      uncertainties.push(
        `Ingredients and preparation are not verified by a reliable source.${claimNote}`,
      );
    }

    const sourceAttribution = candidate.menuUpdatedAt
      ? `${candidate.sourceLabel} (updated ${candidate.menuUpdatedAt.slice(0, 10)})`
      : `${candidate.sourceLabel} (update date unknown)`;

    // 1. Hard dietary block always wins -> excluded.
    if (ruleMark?.verdict === "blocked") {
      excluded.push({
        id: candidate.id,
        venueName: candidate.venueName,
        itemName: candidate.itemName,
        status: "blocked",
        distanceMeters: candidate.distanceMeters,
        priceUsd,
        priceStatus,
        withinBudget,
        matchedConstraints,
        uncertainties,
        blockedReason: ruleMark.reason,
        questionToAsk: null,
        sourceAttribution,
        menuUpdatedAt: candidate.menuUpdatedAt,
        ruleMark,
      });
      continue;
    }

    // 2. Closed venue -> excluded as unavailable.
    if (candidate.isOpen === false) {
      excluded.push({
        id: candidate.id,
        venueName: candidate.venueName,
        itemName: candidate.itemName,
        status: "unavailable",
        distanceMeters: candidate.distanceMeters,
        priceUsd,
        priceStatus,
        withinBudget,
        matchedConstraints,
        uncertainties: ["Venue is currently closed.", ...uncertainties],
        blockedReason: "Venue is currently closed.",
        questionToAsk: null,
        sourceAttribution,
        menuUpdatedAt: candidate.menuUpdatedAt,
        ruleMark,
      });
      continue;
    }

    // 3. Over-budget verified item -> excluded.
    if (withinBudget === false) {
      excluded.push({
        id: candidate.id,
        venueName: candidate.venueName,
        itemName: candidate.itemName,
        status: "unavailable",
        distanceMeters: candidate.distanceMeters,
        priceUsd,
        priceStatus,
        withinBudget,
        matchedConstraints,
        uncertainties,
        blockedReason: `Above your $${maxBudgetUsd!.toFixed(2)} budget.`,
        questionToAsk: null,
        sourceAttribution,
        menuUpdatedAt: candidate.menuUpdatedAt,
        ruleMark,
      });
      continue;
    }

    // 4. Unverified dietary status, missing/unverified ingredients, stale menu, unknown hours, or
    //    unconfirmed budget when a budget cap was requested -> NEVER admitted as eligible!
    const budgetUnconfirmed = maxBudgetUsd !== null && withinBudget === null;
    if (
      ruleMark?.verdict === "unknown"
      || missingIngredients
      || menuStale
      || candidate.isOpen === null
      || budgetUnconfirmed
    ) {
      if (candidate.isOpen === null) {
        uncertainties.push("Current venue hours could not be verified.");
      }
      if (ruleMark?.verdict === "unknown") {
        uncertainties.push(ruleMark.reason);
      }
      const askBudget = budgetUnconfirmed
        ? ` and confirm whether the total fits under $${maxBudgetUsd.toFixed(2)}`
        : "";
      needsVerification.push({
        id: candidate.id,
        venueName: candidate.venueName,
        itemName: candidate.itemName,
        status: "unverified",
        distanceMeters: candidate.distanceMeters,
        priceUsd,
        priceStatus,
        withinBudget,
        matchedConstraints,
        uncertainties,
        blockedReason: null,
        questionToAsk: `Ask ${candidate.venueName} for the full ingredient list, preparation oil/seasonings, and cross-contact details for ${candidate.itemName}${askBudget}.`,
        sourceAttribution,
        menuUpdatedAt: candidate.menuUpdatedAt,
        ruleMark,
      });
      continue;
    }

    // 5. Open, fresh menu, verified ingredients, passes D4 food rules.
    matchedConstraints.push("Checked against your current food rules");
    matchedConstraints.push("Verified ingredient list");
    matchedConstraints.push("Open now");
    eligible.push({
      id: candidate.id,
      venueName: candidate.venueName,
      itemName: candidate.itemName,
      status: "eligible",
      distanceMeters: candidate.distanceMeters,
      priceUsd,
      priceStatus,
      withinBudget,
      matchedConstraints,
      uncertainties,
      blockedReason: null,
      questionToAsk: null,
      sourceAttribution,
      menuUpdatedAt: candidate.menuUpdatedAt,
      ruleMark: null,
    });
  }

  return {
    status: liveMenuFeedConnected ? "ready" : "fallback_no_live_feed",
    locationFallbackUsed,
    areaUsed,
    maxBudgetUsd,
    liveMenuFeedConnected,
    sourceAttribution: liveMenuFeedConnected
      ? "Licensed menu partner"
      : "No live restaurant menu feed connected (prices not invented)",
    notice:
      eligible.length > 0
        ? `Showing ${eligible.length} verified option${eligible.length === 1 ? "" : "s"} near ${areaUsed.label}.`
        : needsVerification.length > 0
          ? `No fully verified lunch options near ${areaUsed.label}. Unverified items are shown separately with questions to ask the restaurant.`
          : `No eligible lunch options matched in ${areaUsed.label}. Try another area or cook from your pantry.`,
    eligible,
    needsVerification,
    excluded,
  };
}
