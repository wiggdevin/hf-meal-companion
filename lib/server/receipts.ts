/** Prices from a photo of a grocery receipt: one model call reads it, the photo is deleted, the person checks the lines, and only those are saved. */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { AttestationRefused } from "@/lib/ai/attestation";
import { SchemaRejection } from "@/lib/ai/call";
import { recordImageBytes } from "@/lib/ai/media-telemetry";
import { planPhotoModel } from "@/lib/ai/models";
import { generateOpenRouter } from "@/lib/ai/openrouter";
import { receiptPayload } from "@/lib/ai/openrouter-payloads";
import { openRouterConfigured } from "@/lib/ai/provider-env";
import { RECEIPT_MAX_OUTPUT_TOKENS, RECEIPT_UNITS, receiptSchema, type ReceiptOutput } from "@/lib/ai/receipt";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { deleteMedia, ownedObjectKey, type fetchOwnedObject } from "@/lib/server/media";
import { fetchAllRows } from "@/lib/server/paged-read";
import { dbResult, readStrippedPhoto, throwModelError, unavailable } from "@/lib/server/plan-shopping-shared";
import { sharedPricesEnabled } from "@/lib/server/shared-prices";
import type { AveragePrices } from "@/lib/shopping/average/estimate";
import raw from "@/lib/shopping/average/prices.json";
import { chainOf } from "@/lib/shopping/chains";
import { quoteGramsPerUnit, quoteKeyForLine } from "@/lib/shopping/pricing";
import { againstAverage, draftOf, foodName, MAX_LINES, quoteOf, receiptDay, receiptLevel, stateCode, storeName, type ReceiptDraft } from "@/lib/shopping/receipt/read";
import { createFingerprint } from "@/lib/shopping/repository";

const PRICES: AveragePrices = raw;
/** A long receipt takes the model some seconds. The route has 45. */
const BUDGET_MS = 32_000, ATTEMPT_MS = 25_000;
const UNAVAILABLE = "Reading receipts isn’t available right now. Try again later.", UNREAD = "I couldn’t read that receipt. Lay it flat in good light and take the photo again.";

export const receiptScanEnabled = (env: Record<string, string | undefined> = process.env): boolean =>
  ["1", "true", "on"].includes((env.RECEIPT_SCAN_ENABLED ?? "").trim().toLowerCase());
export function assertReceiptScanEnabled(): void {
  if (!receiptScanEnabled()) throw new HttpError(404, "receipts_unavailable", "Reading receipts isn’t available yet.");
}
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The person's own day, as the phone says it. It is at most one day from the server's. */
export function dayOf(said: string | undefined, now = new Date()): string {
  const near = [-1, 0, 1].map((d) => new Date(now.getTime() + d * 86_400_000).toISOString().slice(0, 10));
  return said && near.includes(said) ? said : near[1];
}

const PROVINCE = /^(?:ab|bc|mb|nb|nl|ns|nt|nu|on|pe|qc|sk|yt)$/i;
/** Canada pays in dollars too. When the receipt does not say which, a US state or a known chain has to. */
function fromUs({ currency, state, store }: ReceiptOutput): boolean {
  if (PROVINCE.test((state ?? "").trim())) return false;
  const said = (currency ?? "").trim();
  return said ? /^(?:usd|us\$|\$)$/i.test(said) : stateCode(state) !== null || chainOf(store) !== null;
}
export type ReceiptDeps = { fetchObject?: typeof fetchOwnedObject; generate?: typeof generateOpenRouter; removePhoto?: typeof deleteMedia };
/** Reads the photo once and deletes it, also when reading fails or `admit` says that it was one too many. Nothing is saved here. */
export async function draftReceipt(
  admin: SupabaseClient, userId: string, photo: { mediaPath: string; today: string; admit: () => Promise<void> }, deps: ReceiptDeps = {},
): Promise<ReceiptDraft> {
  const { mediaPath, today, admit } = photo;
  // Before anything can delete it: a path that is not the person's own is somebody else's photo.
  if (ownedObjectKey(mediaPath, userId) === null) throw new HttpError(403, "media_not_owned", "That file is not yours.");
  let read: ReceiptOutput, missing = false;
  try {
    await admit();
    const { bytes, mimeType } = await readStrippedPhoto(admin, userId, mediaPath, "That photo is too large. Try taking it again.", deps.fetchObject);
    if (!deps.generate && !openRouterConfigured()) throw new HttpError(503, "provider_unavailable", UNAVAILABLE);
    recordImageBytes("receipt", bytes);
    // Only this provider: it keeps nothing. No other one is asked when it fails.
    read = await (deps.generate ?? generateOpenRouter)({
      payload: receiptPayload({ bytes, mimeType }), userId, admin, schema: receiptSchema, modelId: planPhotoModel(),
      maxOutputTokens: RECEIPT_MAX_OUTPUT_TOKENS, timeoutMs: BUDGET_MS, attemptTimeoutMs: ATTEMPT_MS,
    });
  } catch (e) {
    missing = e instanceof HttpError && e.code === "not_found";
    throwModelError(e, e instanceof AttestationRefused, e instanceof SchemaRejection, { unavailable: UNAVAILABLE, schema: UNREAD, fallback: UNAVAILABLE, log: "receipt read failed" });
  } finally {
    // When this fails, the daily sweep deletes it. A photo that is not there yet stays on the sweep's list: it can still arrive.
    if (!missing) await (deps.removePhoto ?? deleteMedia)(admin, mediaPath).catch(() => console.error("receipt photo stays for the sweep"));
  }
  if (read.kind !== "receipt") throw new HttpError(422, "not_a_receipt", "That doesn’t look like a store receipt. Try another photo.");
  if (!fromUs(read)) throw new HttpError(422, "receipt_us_only", "Receipts work for stores in the United States only, for now.");
  const draft = draftOf(read, PRICES, today);
  if (draft.lines.length === 0) throw new HttpError(422, "receipt_empty", UNREAD);
  return draft;
}

export const ReceiptBody = z.strictObject({
  receiptId: z.uuid(), store: z.string().trim().min(1).max(120), state: z.string().length(2).nullable(),
  date: z.string().regex(DAY), today: z.string().regex(DAY).optional(),
  /** The person said that these prices may count for others. Left out is no. */
  share: z.boolean().optional(),
  lines: z.array(z.strictObject({
    name: z.string().trim().min(1).max(160), paid: z.number().positive().max(500), count: z.number().int().min(1).max(99),
    size: z.number().positive().max(100_000), unit: z.enum(RECEIPT_UNITS), weighed: z.boolean(),
  }).refine((l) => !l.weighed || (l.count === 1 && ["g", "kg", "oz", "lb"].includes(l.unit)), "a weighed food has a weight")).min(1).max(MAX_LINES),
});
export type ReceiptInput = z.infer<typeof ReceiptBody>;
/** `level`: how far the prices are from the US average, or null when too few of the foods have one. */
export type ReceiptSaved = { receiptId: string; saved: number; removed: boolean; shared: boolean; level: { percent: number; foods: number } | null };

const fail = (e: unknown): never => unavailable("receipts_unavailable_now", "Your receipt couldn’t be saved. Try again shortly.", e);
export async function saveReceipt(userId: string, input: ReceiptInput, now = new Date()): Promise<{ created: boolean; receipt: ReceiptSaved }> {
  const { receiptId, today, share, ...said } = input;
  const day = receiptDay(said.date, dayOf(today, now)), store = storeName(said.store);
  if (!day) throw new HttpError(400, "bad_request", "Check the date of the receipt.");
  if (!store) throw new HttpError(400, "bad_request", "Say which store it was.");
  // The person can have typed over a name, so each one is looked at again.
  const lines = said.lines.flatMap((line) => {
    const name = foodName(line.name), price = quoteOf(line);
    return name && price.amount > 0 && price.amount <= 100_000 ? [{ name, price, against: againstAverage({ ...line, name }, PRICES) }] : [];
  });
  if (lines.length === 0) throw new HttpError(400, "bad_request", "There is no food on this receipt.");
  const data = await dbResult(adminClient().rpc("shopping_receipt_save", {
    p_user_id: userId, p_receipt_id: receiptId, p_fingerprint: createFingerprint(said), p_store_name: store, p_chain: chainOf(store),
    p_region: stateCode(said.state), p_currency: "USD", p_observed_at: `${day}T12:00:00Z`,
    p_lines: lines.map(({ name, price, against }) => ({ food_key: quoteKeyForLine({ identity: null, name }), name, ...price,
      grams_per_unit: quoteGramsPerUnit(price), average_key: against?.key ?? null, average_ratio: against?.ratio ?? null })),
    // A repeat can stop sharing, and never start it again. While sharing is not on offer, a yes is no answer.
    p_shared: share !== true ? false : sharedPricesEnabled() ? true : null,
  }), fail) as { status?: string; saved?: number; removed?: boolean; shared?: boolean } | null;
  if (data?.status === "idempotency_conflict") throw new HttpError(409, "idempotency_conflict", "This receipt was already saved with other lines.");
  if (!data || (data.status !== "created" && data.status !== "existing")) return fail(new Error("unexpected receipt answer"));
  const level = receiptLevel(lines.flatMap(({ against }) => against ?? []));
  return { created: data.status === "created", receipt: { receiptId, saved: Number(data.saved), removed: data.removed === true, shared: data.shared === true, level } };
}
export type ReceiptKept = { receiptId: string; store: string; date: string; foods: number; shared: boolean };
/** The receipts that the account has, newest first, so that each one can be removed. */
export async function listReceipts(client: SupabaseClient, userId: string): Promise<ReceiptKept[]> {
  const rows = await fetchAllRows<{ receipt_id: string; store_name: string; observed_at: string; shared: boolean }>((from, to) => client.from("user_price_quotes")
    .select("receipt_id,store_name,observed_at,shared").eq("user_id", userId).eq("source", "receipt").is("deleted_at", null).order("id").range(from, to)).catch(fail);
  const found = new Map<string, ReceiptKept>();
  for (const { receipt_id: receiptId, store_name: store, observed_at: at, shared } of rows) {
    found.set(receiptId, { receiptId, store, date: new Date(at).toISOString().slice(0, 10), foods: (found.get(receiptId)?.foods ?? 0) + 1, shared });
  }
  return [...found.values()].sort((a, b) => b.date.localeCompare(a.date));
}
/** Wipes the foods, the prices, the store and the day. An empty mark stays, so that a late repeat does not bring the receipt back. */
export async function removeReceipt(userId: string, receiptId: string): Promise<void> {
  const lines = await dbResult(adminClient().rpc("shopping_receipt_remove", { p_user_id: userId, p_receipt_id: receiptId }), fail);
  if (!lines) throw new HttpError(404, "not_found", "Receipt not found.");
}
