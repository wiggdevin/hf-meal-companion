/**
 * The phone's side of the price book and section moves (Phase 20 1a, spec D9-D11). Every call
 * goes out under the account handle it is given, so an answer for an account that has since
 * changed is never acted on (`accountFetch` throws `AccountChanged`).
 */
import { AISLES, type Aisle } from "@/lib/foods/aisle";
import { AccountChanged, accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { ShoppingRequestFailed } from "@/lib/shopping-client";
import { SHOPPING_COMING_SOON } from "@/lib/recipe-pilot-copy";
import { VALID_BASIS_UNITS, type PriceBookQuote, type PriceUnit, type QuoteBasis } from "@/lib/shopping/pricing";

/** "off": the price flag (or Shopping) is off; "failed": prices could not be read this time. */
export type PriceBookState =
  | { status: "loading" | "off" | "failed"; quotes: [] }
  | { status: "ready"; quotes: PriceBookQuote[] };

export type QuoteInput = {
  requestId: string; key: string; name: string;
  storeId: string | null; storeName: string | null;
  basis: QuoteBasis; amount: number; quantity: number; unit: PriceUnit; currency: string;
};

const SECTION_IDS = new Set<string>(AISLES.map((row) => row.id));
const BASES = new Set<string>(Object.keys(VALID_BASIS_UNITS));
const UNITS = new Set<string>(Object.values(VALID_BASIS_UNITS).flat());
const SOURCES = new Set(["manual", "receipt", "api", "crowd"]);

const text = (value: unknown): value is string => typeof value === "string";
const textOrNull = (value: unknown): value is string | null => value === null || typeof value === "string";
const positive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

/** One quote from the wire, or null when any field is malformed (never read as 0). */
export function asQuote(value: unknown): PriceBookQuote | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (!text(row.id) || !text(row.key) || !textOrNull(row.storeId) || !textOrNull(row.storeName)) return null;
  if (!text(row.basis) || !BASES.has(row.basis) || !text(row.unit) || !UNITS.has(row.unit)) return null;
  if (!positive(row.amount) || !positive(row.quantity)) return null;
  if (row.gramsPerUnit !== null && !positive(row.gramsPerUnit)) return null;
  if (!text(row.currency) || !/^[A-Z]{3}$/.test(row.currency) || !text(row.source) || !SOURCES.has(row.source)) return null;
  if (!text(row.observedAt) || !text(row.createdAt)) return null;
  return {
    id: row.id, key: row.key, storeId: row.storeId, storeName: row.storeName,
    basis: row.basis as QuoteBasis, amount: row.amount, quantity: row.quantity, unit: row.unit as PriceUnit,
    gramsPerUnit: row.gramsPerUnit as number | null, currency: row.currency,
    source: row.source as PriceBookQuote["source"], observedAt: row.observedAt, createdAt: row.createdAt,
  };
}

async function errorCode(h: AccountHandle, res: Response): Promise<string> {
  try {
    const body = await accountJson<{ error?: unknown } | null>(h, res);
    return text(body?.error) ? body.error : "";
  } catch (cause) {
    if (cause instanceof AccountChanged) throw cause;
    return "";
  }
}

const json = (method: string, value: unknown): RequestInit => ({ method, cache: "no-store",
  headers: { "content-type": "application/json" }, body: JSON.stringify(value) });

/** The account's quotes, or why there are none to show. A network failure is "failed", not "off". */
export async function loadPriceBook(h: AccountHandle): Promise<PriceBookState> {
  let res: Response;
  try { res = await accountFetch(h, "/api/shopping/prices", { cache: "no-store" }, { budget: "prefs" }); }
  catch (cause) {
    if (cause instanceof AccountChanged) throw cause;
    return { status: "failed", quotes: [] };
  }
  if (!res.ok) {
    const code = await errorCode(h, res);
    return { status: code === "price_book_unavailable" || code === "recipe_pilot_unavailable" ? "off" : "failed",
      quotes: [] };
  }
  const body = await accountJson<{ quotes?: unknown }>(h, res);
  if (!Array.isArray(body?.quotes)) return { status: "failed", quotes: [] };
  return { status: "ready", quotes: body.quotes.flatMap((row) => { const quote = asQuote(row); return quote ? [quote] : []; }) };
}

/** Saves one price. A repeat of the same `requestId` answers the quote it already saved. */
/** Saves one quote. `deleted`: a retry of a request whose quote was deleted since (keep it hidden). */
export async function saveQuote(h: AccountHandle, input: QuoteInput):
  Promise<{ quote: PriceBookQuote; deleted: boolean }> {
  const res = await accountFetch(h, "/api/shopping/prices", json("POST", input), { budget: "commit" });
  if (!res.ok) {
    const code = await errorCode(h, res);
    throw new ShoppingRequestFailed(code === "recipe_pilot_unavailable" ? SHOPPING_COMING_SOON
      : code === "price_book_unavailable" ? "Store prices aren't available yet."
        : "Not saved", res.status);
  }
  const body = await accountJson<{ quote?: unknown; deleted?: unknown }>(h, res);
  const quote = asQuote(body?.quote);
  if (!quote) throw new ShoppingRequestFailed("Not saved", res.status);
  return { quote, deleted: body?.deleted === true };
}

/** Deletes one saved price. A quote already gone (404) counts as deleted. */
export async function deleteQuote(h: AccountHandle, id: string): Promise<void> {
  const res = await accountFetch(h, `/api/shopping/prices/${encodeURIComponent(id)}`,
    { method: "DELETE", cache: "no-store" }, { budget: "commit" });
  if (res.ok) return;
  const code = await errorCode(h, res);
  if (code === "not_found") return;
  throw new ShoppingRequestFailed(code === "recipe_pilot_unavailable" ? SHOPPING_COMING_SOON
    : code === "price_book_unavailable" ? "Store prices aren't available yet." : "Not deleted. Try again.", res.status);
}

/** The account's own section for each item name it moved (normalized name key → section). */
export async function loadOverrides(h: AccountHandle): Promise<Map<string, Aisle> | null> {
  let res: Response;
  try { res = await accountFetch(h, "/api/shopping/aisles", { cache: "no-store" }, { budget: "prefs" }); }
  catch (cause) {
    if (cause instanceof AccountChanged) throw cause;
    return null;
  }
  if (!res.ok) { await errorCode(h, res); return null; }
  const body = await accountJson<{ overrides?: unknown }>(h, res);
  if (!Array.isArray(body?.overrides)) return null;
  const map = new Map<string, Aisle>();
  for (const row of body.overrides as { nameKey?: unknown; section?: unknown }[]) {
    if (text(row?.nameKey) && text(row?.section) && SECTION_IDS.has(row.section)) map.set(row.nameKey, row.section as Aisle);
  }
  return map;
}

/** Moves an item name to a section (`section` set) or back to its default one (`null`). */
export async function writeOverride(h: AccountHandle, nameKey: string, section: Aisle | null): Promise<void> {
  const res = await accountFetch(h, "/api/shopping/aisles",
    section ? json("PUT", { nameKey, section }) : json("DELETE", { nameKey }), { budget: "commit" });
  if (!res.ok) {
    await errorCode(h, res);
    throw new ShoppingRequestFailed("That move didn't save. Try again.", res.status);
  }
}
