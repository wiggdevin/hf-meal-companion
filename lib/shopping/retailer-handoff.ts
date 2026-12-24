// Pure retailer handoff builder: never creates an order receipt or mutates pantry/cart state.
import { z } from "zod";
import { packageCount } from "@/lib/shopping/aggregate";
import { netGrams } from "@/lib/shopping/pricing";
import { shoppingRuleMark, type ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import type { ShoppingLine, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import type { RuleMark } from "@/lib/types";

export const HANDOFF_CHANNELS = ["pickup", "delivery", "in_store"] as const;
export type HandoffChannel = (typeof HANDOFF_CHANNELS)[number];
export const HANDOFF_NON_ORDER_WARNING = "Opening a retailer link never places an order, charges your account, or changes your cart or pantry.";

export const RETAILER_CATALOG: readonly {
  key: string; label: string; supportedChannels: readonly HandoffChannel[]; handoffBaseUrl: string; livePartnerConnected: boolean;
}[] = [
  { key: "instacart_handoff", label: "Instacart", supportedChannels: ["pickup", "delivery"], handoffBaseUrl: "https://www.instacart.com/store", livePartnerConnected: false },
  { key: "kroger_handoff", label: "Kroger", supportedChannels: ["pickup", "delivery", "in_store"], handoffBaseUrl: "https://www.kroger.com/search", livePartnerConnected: false },
  { key: "walmart_handoff", label: "Walmart", supportedChannels: ["pickup", "delivery", "in_store"], handoffBaseUrl: "https://www.walmart.com/search", livePartnerConnected: false },
  { key: "generic_handoff", label: "Other retailer", supportedChannels: ["pickup", "delivery", "in_store"], handoffBaseUrl: "", livePartnerConnected: false },
];

export const handoffRequestSchema = z.object({
  periodId: z.uuid(),
  retailerKey: z.enum(RETAILER_CATALOG.map((r) => r.key) as [string, ...string[]]),
  storePlaceId: z.string().trim().min(1).max(200).nullable().optional(),
  channel: z.enum(HANDOFF_CHANNELS),
}).strict();
export type HandoffRequest = z.infer<typeof handoffRequestSchema>;
export type HandoffMatchedItem = {
  lineId: string; name: string; buyGrams: number; packs: number | null;
  packageGrams: number | null; storePlaceId: string | null; foodRefId: string | null; foodDbId: string | null;
};
export type HandoffUncoveredReason = "rule_blocked" | "rule_unverified" | "missing_identity" | "unknown_quantity";
export type HandoffUncoveredItem = { lineId: string; name: string; reasonCode: HandoffUncoveredReason; reason: string; ruleMark: RuleMark | null };
export type RetailerHandoffPayload = {
  periodId: string; retailerKey: string; retailerLabel: string; storePlaceId: string | null;
  channel: HandoffChannel; channelSupported: boolean; livePartnerConnected: boolean;
  isOrderReceipt: false; nonOrderWarning: string; availabilityNotice: string;
  matched: HandoffMatchedItem[]; uncovered: HandoffUncoveredItem[];
  matchedCount: number; uncoveredCount: number; handoffUrl: string | null;
};
export type HandoffSessionRecord = {
  id: string; userId: string; periodId: string; retailerKey: string; storePlaceId: string | null;
  channel: HandoffChannel; matchedCount: number; uncoveredCount: number; isOrderReceipt: false; createdAt: string;
};

export const findRetailer = (key: string) => RETAILER_CATALOG.find((e) => e.key === key) ?? null;

export function buildRetailerHandoffPayload(input: {
  periodId: string; retailerKey: string; storePlaceId?: string | null;
  channel: HandoffChannel; lines: readonly ShoppingLine[]; ruleContext: ShoppingRuleContext;
  windows?: readonly ShoppingPurchaseWindow[];
}): RetailerHandoffPayload {
  const retailer = findRetailer(input.retailerKey) ?? RETAILER_CATALOG[RETAILER_CATALOG.length - 1];
  const storePlaceId = input.storePlaceId?.trim() || null;
  const scoped = input.lines.filter((l) => !l.checked && (!storePlaceId || !l.storePlaceId || l.storePlaceId === storePlaceId));
  const matched: HandoffMatchedItem[] = []; const uncovered: HandoffUncoveredItem[] = [];
  const miss = (line: ShoppingLine, reasonCode: HandoffUncoveredReason, reason: string, ruleMark: RuleMark | null = null) =>
    uncovered.push({ lineId: line.id, name: line.name, reasonCode, reason, ruleMark });

  /** Still to buy: less the pantry stock, and on a monthly list less the weeks already bought. */
  const stillToBuy = (line: ShoppingLine): number | null => {
    const weeks = (input.windows ?? []).filter((w) => w.lineId === line.id);
    if (!weeks.some((w) => w.checked)) return netGrams(line);
    return weeks.reduce<number | null>((sum, w) => {
      const grams = w.checked ? 0 : netGrams(w);
      return sum === null || grams === null ? null : sum + grams;
    }, 0);
  };

  for (const line of scoped) {
    const grams = stillToBuy(line);
    if (grams !== null && Math.round(grams) === 0) continue;
    const ruleMark = shoppingRuleMark(line, input.ruleContext);
    if (ruleMark?.verdict === "blocked") { miss(line, "rule_blocked", `Held back by your current food rules: ${ruleMark.reason}`, ruleMark); continue; }
    if (ruleMark?.verdict === "unknown") { miss(line, "rule_unverified", `Food-rule check could not be verified: ${ruleMark.reason}`, ruleMark); continue; }
    if (!line.identity?.foodRefId && !line.identity?.foodDbId) { miss(line, "missing_identity", "No matched catalog product yet; add this item manually at the retailer."); continue; }
    if (grams === null || !(grams > 0) || line.purchaseConversionStatus !== "known") { miss(line, "unknown_quantity", "Purchase quantity is not known reliably; confirm pack size at the retailer."); continue; }
    matched.push({
      lineId: line.id, name: line.name, buyGrams: Math.round(grams),
      packs: line.packageGrams && line.packageGrams > 0 ? packageCount(grams, line.packageGrams) : null,
      packageGrams: line.packageGrams ? Math.round(line.packageGrams) : null,
      storePlaceId: line.storePlaceId ?? null, foodRefId: line.identity?.foodRefId ?? null, foodDbId: line.identity?.foodDbId ?? null,
    });
  }
  const channelSupported = retailer.supportedChannels.includes(input.channel);
  const ch = input.channel.replace("_", " ");
  const handoffUrl = channelSupported && retailer.handoffBaseUrl && matched.length
    ? `${retailer.handoffBaseUrl}?${new URLSearchParams({ q: matched.slice(0, 12).map((i) => i.name).join(", "), channel: input.channel })}` : null;
  const availabilityNotice = !channelSupported ? `${retailer.label} does not support ${ch} handoff. Choose ${retailer.supportedChannels.map((c) => c.replace("_", " ")).join(" or ")} instead.`
    : retailer.livePartnerConnected ? `Checked ${ch} availability with ${retailer.label}.`
      : `Live ${retailer.label} SKU inventory and ${ch} slots are not connected yet. Review items and availability directly at ${retailer.label}.`;
  return {
    periodId: input.periodId, retailerKey: retailer.key, retailerLabel: retailer.label, storePlaceId,
    channel: input.channel, channelSupported, livePartnerConnected: retailer.livePartnerConnected,
    isOrderReceipt: false, nonOrderWarning: HANDOFF_NON_ORDER_WARNING, availabilityNotice,
    matched, uncovered, matchedCount: matched.length, uncoveredCount: uncovered.length, handoffUrl,
  };
}
