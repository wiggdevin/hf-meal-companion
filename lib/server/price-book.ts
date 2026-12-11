/**
 * The price book (Phase 20 1a, spec D10). Quotes are read with the session client (owner-select
 * RLS) and written only through the two service-role functions of migration 20270111090000, after
 * the route checked Shopping access and `PRICE_BOOK_ENABLED`. The function sets
 * `source = 'manual'`, so no client can claim a receipt, api or crowd price.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { fetchAllRows } from "@/lib/server/paged-read";
import { quoteGramsPerUnit, VALID_BASIS_UNITS, type PriceBookQuote } from "@/lib/shopping/pricing";
import { createFingerprint } from "@/lib/shopping/repository";

/** Days of quotes GET returns. */
export const QUOTE_WINDOW_DAYS = 90;
/** How far ahead of the server clock an `observedAt` may be. */
const FUTURE_SLACK_MS = 10 * 60 * 1000;

export function priceBookEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return ["1", "true", "on"].includes((env.PRICE_BOOK_ENABLED ?? "").trim().toLowerCase());
}

/** Shopping access first (404 recipe_pilot_unavailable), then the price-book flag. */
/** Call after `requireRecipeUser` in each price route: 404 while `PRICE_BOOK_ENABLED` is off. */
export function assertPriceBookEnabled(): void {
  if (!priceBookEnabled()) {
    throw new HttpError(404, "price_book_unavailable", "Store prices aren't available yet.");
  }
}

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
export const QuoteBody = z.strictObject({
  requestId: z.uuid(),
  key: text(1, 400),
  name: text(1, 160),
  storeId: text(1, 200).nullable().optional(),
  storeName: text(1, 120).nullable().optional(),
  basis: z.enum(["package", "per_weight", "each"]),
  amount: z.number().finite().positive().max(100_000),
  quantity: z.number().finite().positive().max(100_000),
  unit: z.enum(["g", "kg", "oz", "lb", "ml", "l", "fl_oz", "each"]),
  currency: z.string().regex(/^[A-Z]{3}$/),
  observedAt: z.iso.datetime({ offset: true }).optional(),
}).refine((body) => VALID_BASIS_UNITS[body.basis].includes(body.unit), "unit does not fit basis");
export type QuoteInput = z.infer<typeof QuoteBody>;

type Row = Record<string, unknown>;
const COLUMNS = "id,food_key,store_id,store_name,basis,amount,quantity,unit,grams_per_unit,currency,source,observed_at,created_at";

function quote(row: Row): PriceBookQuote {
  return {
    id: String(row.id), key: String(row.food_key),
    storeId: (row.store_id as string | null) ?? null, storeName: (row.store_name as string | null) ?? null,
    basis: row.basis as PriceBookQuote["basis"], amount: Number(row.amount), quantity: Number(row.quantity),
    unit: row.unit as PriceBookQuote["unit"],
    gramsPerUnit: row.grams_per_unit == null ? null : Number(row.grams_per_unit),
    currency: String(row.currency), source: row.source as PriceBookQuote["source"],
    observedAt: new Date(String(row.observed_at)).toISOString(),
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

function unavailable(error: unknown): never {
  throw new HttpError(503, "price_book_unavailable_now", "Prices are unavailable. Try again shortly.",
    { cause: error });
}

/** The food-db id inside an identity key (D4), for a volume package's density. */
function foodDbIdOf(key: string): string | null {
  if (!key.startsWith("[")) return null;
  try {
    const parts: unknown = JSON.parse(key);
    return Array.isArray(parts) && typeof parts[1] === "string" ? parts[1] : null;
  } catch { return null; }
}

/** The account's live quotes observed in the last 90 days, complete or not at all. */
export async function listQuotes(client: SupabaseClient, userId: string, now = new Date()):
  Promise<PriceBookQuote[]> {
  const since = new Date(now.getTime() - QUOTE_WINDOW_DAYS * 86_400_000).toISOString();
  try {
    const rows = await fetchAllRows<Row>((from, to) => client.from("user_price_quotes").select(COLUMNS)
      .eq("user_id", userId).is("deleted_at", null).gte("observed_at", since)
      .order("id").range(from, to));
    return rows.map(quote);
  } catch (error) { return unavailable(error); }
}

/** Records one quote. `created` is false for a repeat of the same request; `deleted` is true when
 *  that repeat names a quote deleted since, which stays deleted and must not show again. */
export async function recordQuote(userId: string, input: QuoteInput, now = new Date()):
  Promise<{ created: boolean; deleted: boolean; quote: PriceBookQuote }> {
  const observedAt = input.observedAt ? new Date(input.observedAt) : now;
  if (observedAt.getTime() > now.getTime() + FUTURE_SLACK_MS) {
    throw new HttpError(400, "bad_request", "A price can't be dated in the future.");
  }
  const { requestId, ...details } = input;
  const fingerprint = createFingerprint({ ...details, storeId: details.storeId ?? null,
    storeName: details.storeName ?? null, observedAt: input.observedAt ?? null });
  const grams = quoteGramsPerUnit({ basis: input.basis, quantity: input.quantity, unit: input.unit,
    foodDbId: foodDbIdOf(input.key) });
  if (input.basis === "per_weight" && grams === null) {
    throw new HttpError(400, "bad_request", "A per-weight price needs a weight unit.");
  }
  const { data, error } = await adminClient().rpc("shopping_price_quote_record", {
    p_user_id: userId, p_request_id: requestId, p_fingerprint: fingerprint,
    p_food_key: input.key, p_name: input.name, p_store_id: input.storeId ?? null,
    p_store_name: input.storeName ?? null, p_basis: input.basis, p_amount: input.amount,
    p_quantity: input.quantity, p_unit: input.unit, p_grams_per_unit: grams,
    p_currency: input.currency, p_observed_at: observedAt.toISOString(),
  });
  if (error) return unavailable(error);
  const receipt = data as { status?: string; quote?: Row | null } | null;
  if (receipt?.status === "idempotency_conflict") {
    throw new HttpError(409, "idempotency_conflict", "This request ID was already used with a different price.");
  }
  if (!receipt?.quote || (receipt.status !== "created" && receipt.status !== "existing")) {
    return unavailable(new Error("unexpected price receipt"));
  }
  return { created: receipt.status === "created", deleted: receipt.quote.deleted_at != null,
    quote: quote(receipt.quote) };
}

/** Soft-deletes one of the account's quotes; 404 when the account has none with that id. */
export async function deleteQuote(userId: string, id: string): Promise<void> {
  const { data, error } = await adminClient().rpc("shopping_price_quote_delete",
    { p_user_id: userId, p_id: id });
  if (error) return unavailable(error);
  if (!data) throw new HttpError(404, "not_found", "Price not found.");
}
