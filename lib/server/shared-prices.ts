/** Prices of receipts, compared between stores: the person's own, and what at least three others share. Sharing is a choice, off by itself, and can be taken back at any time. */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { fetchAllRows } from "@/lib/server/paged-read";
import { dbResult, unavailable } from "@/lib/server/plan-shopping-shared";
import { estimateList, type AverageLine, type AveragePrices } from "@/lib/shopping/average/estimate";
import raw from "@/lib/shopping/average/prices.json";
import { chainOf } from "@/lib/shopping/chains";
import { compareStores, type SharedPrice, type StorePrices } from "@/lib/shopping/receipt/compare";

const PRICES: AveragePrices = raw;
/** As long as the shared prices look back (`shopping_shared_prices`). */
const DAYS = 180;
export const sharedPricesEnabled = (env: Record<string, string | undefined> = process.env): boolean =>
  ["1", "true", "on"].includes((env.SHARED_PRICES_ENABLED ?? "").trim().toLowerCase());
export function assertSharedPricesEnabled(): void {
  if (!sharedPricesEnabled()) throw new HttpError(404, "shared_prices_unavailable", "Sharing prices isn’t available yet.");
}
const fail = (e: unknown): never => unavailable("shared_prices_unavailable_now", "Store prices couldn’t be read. Try again shortly.", e);

/** One receipt of the account, or all of them with null. Answers how many lines are shared, or not shared, now. */
export const shareReceipts = async (userId: string, receiptId: string | null, shared: boolean): Promise<number> =>
  Number(await dbResult(adminClient().rpc("shopping_receipts_share", { p_user_id: userId, p_receipt_id: receiptId, p_shared: shared }), fail));

const Shared = z.array(z.object({
  scope: z.enum(["state", "us"]), chain: z.string().min(1), food: z.string().min(1).nullable(), ratio: z.number().positive(), people: z.number().int().min(3), month: z.string().regex(/^\d{4}-\d{2}$/),
}));
async function readShared(stores: readonly string[], state: string | null): Promise<SharedPrice[]> {
  const chains = [...new Set(stores.flatMap((store) => chainOf(store) ?? []))];
  if (!sharedPricesEnabled() || !chains.length) return [];
  const found = Shared.safeParse(await dbResult(adminClient().rpc("shopping_shared_prices", { p_chains: chains, p_region: state, p_levels: PRICES.states }), fail));
  return found.success ? found.data : fail(found.error);
}
type OwnRow = { store_name: string; chain: string | null; region: string | null; average_key: string; average_ratio: number | string };
const readOwn = (client: SupabaseClient, userId: string, now: Date) => fetchAllRows<OwnRow>((from, to) => client.from("user_price_quotes")
  .select("store_name,chain,region,average_key,average_ratio").eq("user_id", userId).eq("source", "receipt").is("deleted_at", null).not("average_ratio", "is", null)
  .gte("observed_at", new Date(now.getTime() - DAYS * 86_400_000).toISOString()).order("id").range(from, to)).catch(fail);

/** `lines` null: there is no list yet, so a store only gets its level. When the shared prices do not come, the person's own are still an answer. */
export async function storePrices(client: SupabaseClient, userId: string, ask: { stores: readonly string[]; lines: readonly AverageLine[] | null; state: string | null }, now = new Date()): Promise<StorePrices> {
  const [own, shared] = await Promise.all([readOwn(client, userId, now), readShared(ask.stores, ask.state).catch((): SharedPrice[] => [])]);
  // A total for a small part of the list would read as the price of all of it.
  const all = ask.lines && estimateList(ask.lines, PRICES, null), list = all?.rows.length && all.priced.length >= all.unpriced.length ? all : null;
  return { stores: compareStores({ stores: ask.stores, state: ask.state, shared, levels: PRICES.states, foods: list && list.rows,
    own: own.map((row) => ({ store: row.store_name, chain: row.chain, region: row.region, key: row.average_key, ratio: Number(row.average_ratio) })) }),
    list: list && { priced: list.priced.length, foods: list.priced.length + list.unpriced.length } };
}
