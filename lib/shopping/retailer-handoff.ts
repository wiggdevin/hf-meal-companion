/**
 * Retailer basket handoff (JADOS 04b). Pure and I/O free.
 *
 * Separates matched items from uncovered items, re-checks every open line against the account's
 * CURRENT D4 food rules, and guarantees that opening a retailer link is NEVER an order receipt
 * and never mutates pantry or cart state.
 */
import { z } from "zod";
import { packageCount } from "@/lib/shopping/aggregate";
import { shoppingRuleMark, type ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import type { ShoppingLine } from "@/lib/shopping/types";
import type { RuleMark } from "@/lib/types";

export const HANDOFF_CHANNELS = ["pickup", "delivery", "in_store"] as const;
export type HandoffChannel = (typeof HANDOFF_CHANNELS)[number];

export const RETAILER_CATALOG: readonly {
  key: string;
  label: string;
  supportedChannels: readonly HandoffChannel[];
  handoffBaseUrl: string;
  livePartnerConnected: boolean;
}[] = [
  {
    key: "instacart_handoff",
    label: "Instacart",
    supportedChannels: ["pickup", "delivery"],
    handoffBaseUrl: "https://www.instacart.com/store",
    livePartnerConnected: false,
  },
  {
    key: "kroger_handoff",
    label: "Kroger",
    supportedChannels: ["pickup", "delivery", "in_store"],
    handoffBaseUrl: "https://www.kroger.com/search",
    livePartnerConnected: false,
  },
  {
    key: "walmart_handoff",
    label: "Walmart",
    supportedChannels: ["pickup", "delivery", "in_store"],
    handoffBaseUrl: "https://www.walmart.com/search",
    livePartnerConnected: false,
  },
  {
    key: "generic_handoff",
    label: "Other retailer",
    supportedChannels: ["pickup", "delivery", "in_store"],
    handoffBaseUrl: "",
    livePartnerConnected: false,
  },
];

const RETAILER_KEYS = RETAILER_CATALOG.map((r) => r.key) as [string, ...string[]];

export const handoffRequestSchema = z
  .object({
    periodId: z.uuid(),
    retailerKey: z.enum(RETAILER_KEYS),
    storePlaceId: z.string().trim().min(1).max(200).nullable().optional(),
    channel: z.enum(HANDOFF_CHANNELS),
  })
  .strict();

export type HandoffRequest = z.infer<typeof handoffRequestSchema>;

export type HandoffMatchedItem = {
  lineId: string;
  name: string;
  buyGrams: number;
  packs: number | null;
  packageGrams: number | null;
  storePlaceId: string | null;
  foodRefId: string | null;
  foodDbId: string | null;
};

export type HandoffUncoveredReason =
  | "rule_blocked"
  | "rule_unverified"
  | "missing_identity"
  | "unknown_quantity";

export type HandoffUncoveredItem = {
  lineId: string;
  name: string;
  reasonCode: HandoffUncoveredReason;
  reason: string;
  ruleMark: RuleMark | null;
};

export type RetailerHandoffPayload = {
  periodId: string;
  retailerKey: string;
  retailerLabel: string;
  storePlaceId: string | null;
  channel: HandoffChannel;
  channelSupported: boolean;
  livePartnerConnected: boolean;
  /** Always false: opening a retailer link never creates an order receipt. */
  isOrderReceipt: false;
  /** Explicit member-facing disclaimer required by JADOS 04b. */
  nonOrderWarning: string;
  availabilityNotice: string;
  matched: HandoffMatchedItem[];
  uncovered: HandoffUncoveredItem[];
  matchedCount: number;
  uncoveredCount: number;
  /** Safe outbound URL preview (null when no external URL applies or 0 matched items). */
  handoffUrl: string | null;
};

export type HandoffSessionRecord = {
  id: string;
  userId: string;
  periodId: string;
  retailerKey: string;
  storePlaceId: string | null;
  channel: HandoffChannel;
  matchedCount: number;
  uncoveredCount: number;
  isOrderReceipt: false;
  createdAt: string;
};

export const HANDOFF_NON_ORDER_WARNING =
  "Opening a retailer link never places an order, charges your account, or changes your cart or pantry.";

export function findRetailer(key: string) {
  return RETAILER_CATALOG.find((entry) => entry.key === key) ?? null;
}

/**
 * Builds a matched-vs-uncovered retailer handoff payload for open shopping lines,
 * re-checking every line against the account's current D4 food rules.
 */
export function buildRetailerHandoffPayload(input: {
  periodId: string;
  retailerKey: string;
  storePlaceId?: string | null;
  channel: HandoffChannel;
  lines: readonly ShoppingLine[];
  ruleContext: ShoppingRuleContext;
}): RetailerHandoffPayload {
  const retailer = findRetailer(input.retailerKey) ?? RETAILER_CATALOG[RETAILER_CATALOG.length - 1];
  const storePlaceId = input.storePlaceId?.trim() || null;
  const openLines = input.lines.filter((line) => !line.checked);
  const scopedLines = storePlaceId
    ? openLines.filter((line) => !line.storePlaceId || line.storePlaceId === storePlaceId)
    : openLines;

  const matched: HandoffMatchedItem[] = [];
  const uncovered: HandoffUncoveredItem[] = [];

  for (const line of scopedLines) {
    const ruleMark = shoppingRuleMark(line, input.ruleContext);
    if (ruleMark?.verdict === "blocked") {
      uncovered.push({
        lineId: line.id,
        name: line.name,
        reasonCode: "rule_blocked",
        reason: `Held back by your current food rules: ${ruleMark.reason}`,
        ruleMark,
      });
      continue;
    }
    if (ruleMark?.verdict === "unknown") {
      uncovered.push({
        lineId: line.id,
        name: line.name,
        reasonCode: "rule_unverified",
        reason: `Food-rule check could not be verified: ${ruleMark.reason}`,
        ruleMark,
      });
      continue;
    }

    const hasIdentity = Boolean(line.identity?.foodRefId || line.identity?.foodDbId);
    if (!hasIdentity) {
      uncovered.push({
        lineId: line.id,
        name: line.name,
        reasonCode: "missing_identity",
        reason: "No matched catalog product yet; add this item manually at the retailer.",
        ruleMark: null,
      });
      continue;
    }

    const grams = line.buyGrams ?? line.needGrams;
    if (grams === null || !(grams > 0) || line.purchaseConversionStatus !== "known") {
      uncovered.push({
        lineId: line.id,
        name: line.name,
        reasonCode: "unknown_quantity",
        reason: "Purchase quantity is not known reliably; confirm pack size at the retailer.",
        ruleMark: null,
      });
      continue;
    }

    const packs = line.packageGrams && line.packageGrams > 0 ? packageCount(grams, line.packageGrams) : null;
    matched.push({
      lineId: line.id,
      name: line.name,
      buyGrams: Math.round(grams),
      packs,
      packageGrams: line.packageGrams ? Math.round(line.packageGrams) : null,
      storePlaceId: line.storePlaceId ?? null,
      foodRefId: line.identity?.foodRefId ?? null,
      foodDbId: line.identity?.foodDbId ?? null,
    });
  }

  const channelSupported = retailer.supportedChannels.includes(input.channel);
  let handoffUrl: string | null = null;
  if (channelSupported && retailer.handoffBaseUrl && matched.length > 0) {
    const query = matched
      .slice(0, 12)
      .map((item) => item.name)
      .join(", ");
    const params = new URLSearchParams({
      q: query,
      channel: input.channel,
    });
    handoffUrl = `${retailer.handoffBaseUrl}?${params.toString()}`;
  }

  const supportedLabel = retailer.supportedChannels
    .map((c) => c.replace("_", " "))
    .join(" or ");
  const availabilityNotice = !channelSupported
    ? `${retailer.label} does not support ${input.channel.replace("_", " ")} handoff. Choose ${supportedLabel} instead.`
    : retailer.livePartnerConnected
      ? `Checked ${input.channel.replace("_", " ")} availability with ${retailer.label}.`
      : `Live ${retailer.label} SKU inventory and ${input.channel.replace("_", " ")} slots are not connected yet. Review items and availability directly at ${retailer.label}.`;

  return {
    periodId: input.periodId,
    retailerKey: retailer.key,
    retailerLabel: retailer.label,
    storePlaceId,
    channel: input.channel,
    channelSupported,
    livePartnerConnected: retailer.livePartnerConnected,
    isOrderReceipt: false,
    nonOrderWarning: HANDOFF_NON_ORDER_WARNING,
    availabilityNotice,
    matched,
    uncovered,
    matchedCount: matched.length,
    uncoveredCount: uncovered.length,
    handoffUrl,
  };
}
