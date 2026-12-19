// Deterministic nearby lunch evaluation: D4 rules, fail-closed unverified items, no invented prices.
import { z } from "zod";
import { shoppingRuleMark, type MarkableItem, type ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import { utcDay } from "@/lib/shopping/shared";
import type { RuleMark } from "@/lib/types";

export const MENU_STALE_AFTER_DAYS = 30;
const str = (max: number) => z.string().trim().min(1).max(max);
const optStr = (max: number) => z.string().trim().max(max).nullable().optional();
export const nearbyLunchCandidateSchema = z.object({
  id: str(120), venueName: str(160), itemName: str(160), ingredients: z.array(str(120)).max(40).default([]),
  ingredientsVerified: z.boolean().default(false), menuClaims: z.array(str(80)).max(12).default([]),
  isOpen: z.boolean().nullable().default(null), distanceMeters: z.number().nonnegative().max(100_000).nullable().default(null),
  priceUsd: z.number().positive().max(10_000).nullable().default(null), sourceLabel: str(120), menuUpdatedAt: z.string().trim().max(40).nullable().default(null),
});
export type NearbyLunchCandidate = z.infer<typeof nearbyLunchCandidateSchema>;
export const nearbyLunchRequestSchema = z.object({
  locationPermission: z.enum(["granted", "denied", "prompt", "manual"]).default("manual"),
  areaQuery: optStr(160), areaKind: z.enum(["home", "travel", "manual"]).default("manual"), areaLabel: optStr(120),
  lat: z.number().finite().min(-90).max(90).nullable().optional(), lng: z.number().finite().min(-180).max(180).nullable().optional(),
  maxBudgetUsd: z.number().positive().max(1000).nullable().optional(), candidates: z.array(nearbyLunchCandidateSchema).max(40).optional(),
}).strict().refine((r) => (r.lat == null) === (r.lng == null), "Latitude and longitude must both be provided or both omitted.");
export type NearbyLunchRequest = z.infer<typeof nearbyLunchRequestSchema>;
export type NearbyLunchOptionStatus = "eligible" | "unverified" | "blocked" | "unavailable";
export type EvaluatedLunchOption = {
  id: string; venueName: string; itemName: string; status: NearbyLunchOptionStatus; distanceMeters: number | null;
  priceUsd: number | null; priceStatus: "verified" | "unavailable"; withinBudget: boolean | null;
  matchedConstraints: string[]; uncertainties: string[]; blockedReason: string | null; questionToAsk: string | null;
  sourceAttribution: string; menuUpdatedAt: string | null; ruleMark: RuleMark | null;
};
export type NearbyLunchResponse = {
  status: "ready" | "needs_manual_area" | "fallback_no_live_feed"; locationFallbackUsed: boolean;
  areaUsed: { kind: "home" | "travel" | "manual"; label: string; query: string | null } | null;
  maxBudgetUsd: number | null; liveMenuFeedConnected: boolean; sourceAttribution: string; notice: string;
  eligible: EvaluatedLunchOption[]; needsVerification: EvaluatedLunchOption[]; excluded: EvaluatedLunchOption[];
};

const menuAgeDays = (menuUpdatedAt: string | null, asOfIso: string) => {
  if (!menuUpdatedAt) return null;
  const diff = utcDay(asOfIso) - utcDay(menuUpdatedAt);
  return Number.isFinite(diff) ? Math.max(0, Math.round(diff)) : null;
};
export const lunchCandidateToMarkable = (c: NearbyLunchCandidate): MarkableItem =>
  ({ name: c.itemName, identity: null, sources: c.ingredients.map((ingredientName) => ({ ingredientName })) });

export function evaluateNearbyLunch(input: { request: NearbyLunchRequest; ruleContext: ShoppingRuleContext; liveMenuFeedConnected: boolean; asOf?: string }): NearbyLunchResponse {
  const { request, ruleContext, liveMenuFeedConnected: live } = input;
  const asOf = input.asOf ?? new Date().toISOString();
  const areaQuery = request.areaQuery?.trim() || null;
  const maxBudgetUsd = request.maxBudgetUsd ?? null;
  const locationFallbackUsed = request.locationPermission === "denied" || request.locationPermission === "manual";
  const areaUsed = { kind: request.areaKind, label: request.areaLabel?.trim() || areaQuery || "Selected area", query: areaQuery };
  const reply = (status: NearbyLunchResponse["status"], notice: string, sourceAttribution: string,
    lists = { eligible: [] as EvaluatedLunchOption[], needsVerification: [] as EvaluatedLunchOption[], excluded: [] as EvaluatedLunchOption[] },
    used: NearbyLunchResponse["areaUsed"] = areaUsed, fallback = locationFallbackUsed): NearbyLunchResponse =>
    ({ status, locationFallbackUsed: fallback, areaUsed: used, maxBudgetUsd, liveMenuFeedConnected: live, sourceAttribution, notice, ...lists });
  if (!areaQuery && (request.lat == null || request.lng == null)) {
    return reply("needs_manual_area", request.locationPermission === "denied"
      ? "Location access is off. Enter a ZIP code, neighborhood, or saved area to check nearby lunch options."
      : "Enter a ZIP code, neighborhood, or choose a saved home/travel area to search.",
    live ? "Licensed menu partner" : "No live restaurant menu feed connected", undefined, null, true);
  }
  const candidates = request.candidates ?? [];
  if (!candidates.length) {
    return reply(live ? "ready" : "fallback_no_live_feed",
      live ? `No nearby lunch menus matched in ${areaUsed.label}. Try another area or cook from your pantry.`
        : `Live restaurant menus and prices are not connected for ${areaUsed.label} yet. JADOS will not invent restaurant prices — check your pantry or cook a planned meal instead.`,
      live ? "Licensed menu partner (0 matching venues)" : "No live restaurant menu feed connected (prices not invented)");
  }
  const eligible: EvaluatedLunchOption[] = []; const needsVerification: EvaluatedLunchOption[] = []; const excluded: EvaluatedLunchOption[] = [];
  for (const c of candidates) {
    const ruleMark = shoppingRuleMark(lunchCandidateToMarkable(c), ruleContext);
    const matchedConstraints: string[] = []; const uncertainties: string[] = [];
    const priceUsd = live && c.priceUsd !== null ? c.priceUsd : null;
    const withinBudget = maxBudgetUsd !== null && priceUsd !== null ? priceUsd <= maxBudgetUsd : null;
    if (maxBudgetUsd !== null) {
      if (withinBudget) matchedConstraints.push(`Within $${maxBudgetUsd.toFixed(2)} budget`);
      else uncertainties.push(priceUsd !== null ? `Listed at $${priceUsd.toFixed(2)}, above your $${maxBudgetUsd.toFixed(2)} budget.` : "Live menu price is unavailable; budget cannot be confirmed.");
    } else if (priceUsd === null) uncertainties.push("Live menu price is unavailable.");
    const ageDays = menuAgeDays(c.menuUpdatedAt, asOf);
    const menuStale = ageDays === null || ageDays > MENU_STALE_AFTER_DAYS;
    if (ageDays === null) uncertainties.push("Menu date is missing; ingredients and pricing may be outdated.");
    else if (ageDays > MENU_STALE_AFTER_DAYS) uncertainties.push(`Menu was last updated ${ageDays} days ago (over ${MENU_STALE_AFTER_DAYS} days old).`);
    const missingIngredients = !c.ingredientsVerified || !c.ingredients.length;
    if (missingIngredients) {
      const claim = c.menuClaims.length ? ` Menu claims (${c.menuClaims.join(", ")}) are unverified without reliable ingredient and preparation evidence.` : "";
      uncertainties.push(`Ingredients and preparation are not verified by a reliable source.${claim}`);
    }
    const base = {
      id: c.id, venueName: c.venueName, itemName: c.itemName, distanceMeters: c.distanceMeters,
      priceUsd, priceStatus: (priceUsd !== null ? "verified" : "unavailable") as "verified" | "unavailable",
      withinBudget, matchedConstraints, uncertainties, blockedReason: null, questionToAsk: null, menuUpdatedAt: c.menuUpdatedAt, ruleMark,
      sourceAttribution: `${c.sourceLabel} (${c.menuUpdatedAt ? `updated ${c.menuUpdatedAt.slice(0, 10)}` : "update date unknown"})`,
    };
    if (ruleMark?.verdict === "blocked") excluded.push({ ...base, status: "blocked", blockedReason: ruleMark.reason });
    else if (c.isOpen === false) excluded.push({ ...base, status: "unavailable", uncertainties: ["Venue is currently closed.", ...uncertainties], blockedReason: "Venue is currently closed." });
    else if (withinBudget === false) excluded.push({ ...base, status: "unavailable", blockedReason: `Above your $${maxBudgetUsd!.toFixed(2)} budget.` });
    else if (ruleMark?.verdict === "unknown" || missingIngredients || menuStale || c.isOpen === null || (maxBudgetUsd !== null && withinBudget === null)) {
      if (c.isOpen === null) uncertainties.push("Current venue hours could not be verified.");
      if (ruleMark?.verdict === "unknown") uncertainties.push(ruleMark.reason);
      const askBudget = maxBudgetUsd !== null && withinBudget === null ? ` and confirm whether the total fits under $${maxBudgetUsd.toFixed(2)}` : "";
      needsVerification.push({ ...base, status: "unverified", questionToAsk: `Ask ${c.venueName} for the full ingredient list, preparation oil/seasonings, and cross-contact details for ${c.itemName}${askBudget}.` });
    } else {
      matchedConstraints.push("Checked against your current food rules", "Verified ingredient list", "Open now");
      eligible.push({ ...base, status: "eligible", ruleMark: null });
    }
  }
  return reply(live ? "ready" : "fallback_no_live_feed",
    eligible.length ? `Showing ${eligible.length} verified option${eligible.length === 1 ? "" : "s"} near ${areaUsed.label}.`
      : needsVerification.length ? `No fully verified lunch options near ${areaUsed.label}. Unverified items are shown separately with questions to ask the restaurant.`
        : `No eligible lunch options matched in ${areaUsed.label}. Try another area or cook from your pantry.`,
    live ? "Licensed menu partner" : "No live restaurant menu feed connected (prices not invented)",
    { eligible, needsVerification, excluded });
}
