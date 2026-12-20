import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { priceBookEnabled } from "@/lib/server/price-book";
import { summarizePrice } from "@/lib/server/preview-price";
import type { PriceSummary } from "@/lib/shopping/pricing";
import type { ShoppingAcceptResult } from "@/lib/shopping/preview-contract";

export async function acceptedPriceSummary(
  client: SupabaseClient, userId: string,
  accepted: Pick<ShoppingAcceptResult, "period" | "lines" | "purchaseWindows">,
): Promise<PriceSummary | null> {
  if (!priceBookEnabled() || !accepted.period) return null;
  try {
    return await summarizePrice(client, userId, { period: accepted.period, lines: accepted.lines,
      windows: accepted.purchaseWindows, readComplete: true, purpose: "POST /api/shopping/accept" });
  } catch (error) {
    console.warn("shopping accept: price summary unavailable", error instanceof Error ? error.message : "unknown");
    return null;
  }
}
