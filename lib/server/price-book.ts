/** Price book quotes: owner-select reads, service-role writes with server-enforced `source = 'manual'`. */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { fetchAllRows } from "@/lib/server/paged-read";
import { dbResult, unavailable } from "@/lib/server/plan-shopping-shared";
import { quoteGramsPerUnit, VALID_BASIS_UNITS, type PriceBookQuote } from "@/lib/shopping/pricing";
import { createFingerprint } from "@/lib/shopping/repository";

export const QUOTE_WINDOW_DAYS = 90;
const FUTURE_SLACK_MS = 10 * 60 * 1000;
const COLUMNS = "id,food_key,store_id,store_name,basis,amount,quantity,unit,grams_per_unit,currency,source,observed_at,created_at";
type Row = Record<string, unknown>;

export const priceBookEnabled = (env: Record<string, string | undefined> = process.env): boolean =>
  ["1", "true", "on"].includes((env.PRICE_BOOK_ENABLED ?? "").trim().toLowerCase());
export function assertPriceBookEnabled(): void {
  if (!priceBookEnabled()) throw new HttpError(404, "price_book_unavailable", "Store prices aren't available yet.");
}
const text = (min: number, max: number) => z.string().trim().min(min).max(max);
export const QuoteBody = z.strictObject({
  requestId: z.uuid(), key: text(1, 400), name: text(1, 160),
  storeId: text(1, 200).nullable().optional(), storeName: text(1, 120).nullable().optional(),
  basis: z.enum(["package", "per_weight", "each"]),
  amount: z.number().finite().positive().max(100_000), quantity: z.number().finite().positive().max(100_000),
  unit: z.enum(["g", "kg", "oz", "lb", "ml", "l", "fl_oz", "each"]),
  currency: z.string().regex(/^[A-Z]{3}$/), observedAt: z.iso.datetime({ offset: true }).optional(),
}).refine((b) => VALID_BASIS_UNITS[b.basis].includes(b.unit), "unit does not fit basis");
export type QuoteInput = z.infer<typeof QuoteBody>;

const fail = (e: unknown): never => unavailable("price_book_unavailable_now", "Prices are unavailable. Try again shortly.", e);
const toQuote = (r: Row): PriceBookQuote => ({
  id: String(r.id), key: String(r.food_key), storeId: (r.store_id as string | null) ?? null, storeName: (r.store_name as string | null) ?? null,
  basis: r.basis as PriceBookQuote["basis"], amount: Number(r.amount), quantity: Number(r.quantity), unit: r.unit as PriceBookQuote["unit"],
  gramsPerUnit: r.grams_per_unit == null ? null : Number(r.grams_per_unit), currency: String(r.currency),
  source: r.source as PriceBookQuote["source"], observedAt: new Date(String(r.observed_at)).toISOString(),
  createdAt: new Date(String(r.created_at)).toISOString(),
});
function foodDbIdOf(key: string): string | null {
  if (!key.startsWith("[")) return null;
  try { const parts: unknown = JSON.parse(key); return Array.isArray(parts) && typeof parts[1] === "string" ? parts[1] : null; }
  catch { return null; }
}
/** The person's own typed prices. What a receipt says (`lib/server/receipts.ts`) has other units, the price of one egg, and is for the store comparison only. */
export async function listQuotes(client: SupabaseClient, userId: string, now = new Date()): Promise<PriceBookQuote[]> {
  const since = new Date(now.getTime() - QUOTE_WINDOW_DAYS * 86_400_000).toISOString();
  try {
    const rows = await fetchAllRows<Row>((from, to) => client.from("user_price_quotes").select(COLUMNS)
      .eq("user_id", userId).neq("source", "receipt").is("deleted_at", null).gte("observed_at", since).order("id").range(from, to));
    return rows.map(toQuote);
  } catch (error) { return fail(error); }
}
export async function recordQuote(userId: string, input: QuoteInput, now = new Date()):
  Promise<{ created: boolean; deleted: boolean; quote: PriceBookQuote }> {
  const observedAt = input.observedAt ? new Date(input.observedAt) : now;
  if (observedAt.getTime() > now.getTime() + FUTURE_SLACK_MS) {
    throw new HttpError(400, "bad_request", "A price can't be dated in the future.");
  }
  const { requestId, ...details } = input;
  const fingerprint = createFingerprint({ ...details, storeId: details.storeId ?? null, storeName: details.storeName ?? null, observedAt: input.observedAt ?? null });
  const grams = quoteGramsPerUnit({ basis: input.basis, quantity: input.quantity, unit: input.unit, foodDbId: foodDbIdOf(input.key) });
  if (input.basis === "per_weight" && grams === null) throw new HttpError(400, "bad_request", "A per-weight price needs a weight unit.");
  const data = await dbResult(adminClient().rpc("shopping_price_quote_record", {
    p_user_id: userId, p_request_id: requestId, p_fingerprint: fingerprint, p_food_key: input.key, p_name: input.name,
    p_store_id: input.storeId ?? null, p_store_name: input.storeName ?? null, p_basis: input.basis, p_amount: input.amount,
    p_quantity: input.quantity, p_unit: input.unit, p_grams_per_unit: grams, p_currency: input.currency, p_observed_at: observedAt.toISOString(),
  }), fail);
  const receipt = data as { status?: string; quote?: Row | null } | null;
  if (receipt?.status === "idempotency_conflict") {
    throw new HttpError(409, "idempotency_conflict", "This request ID was already used with a different price.");
  }
  if (!receipt?.quote || (receipt.status !== "created" && receipt.status !== "existing")) return fail(new Error("unexpected price receipt"));
  return { created: receipt.status === "created", deleted: receipt.quote.deleted_at != null, quote: toQuote(receipt.quote) };
}
export async function deleteQuote(userId: string, id: string): Promise<void> {
  const data = await dbResult(adminClient().rpc("shopping_price_quote_delete", { p_user_id: userId, p_id: id }), fail);
  if (!data) throw new HttpError(404, "not_found", "Price not found.");
}
