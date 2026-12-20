import { AISLES, type Aisle } from "@/lib/foods/aisle";
import { AccountChanged, accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { ShoppingRequestFailed } from "@/lib/shopping-client";
import { SHOPPING_COMING_SOON } from "@/lib/recipe-pilot-copy";
import { jsonInit, readErrorCode } from "@/lib/shopping/client-http";
import { VALID_BASIS_UNITS, type PriceBookQuote, type PriceUnit, type QuoteBasis } from "@/lib/shopping/pricing";
import { positiveNum, text, textOrNull } from "@/lib/shopping/shared";

export type PriceBookState = { status: "loading" | "off" | "failed"; quotes: [] } | { status: "ready"; quotes: PriceBookQuote[] };
export type QuoteInput = {
  requestId: string; key: string; name: string; storeId: string | null; storeName: string | null;
  basis: QuoteBasis; amount: number; quantity: number; unit: PriceUnit; currency: string;
};

const SECTION_IDS = new Set<string>(AISLES.map((r) => r.id));
const BASES = new Set<string>(Object.keys(VALID_BASIS_UNITS));
const UNITS = new Set<string>(Object.values(VALID_BASIS_UNITS).flat());
const SOURCES = new Set(["manual", "receipt", "api", "crowd"]);
const unavailableCopy = (code: string) =>
  code === "recipe_pilot_unavailable" ? SHOPPING_COMING_SOON : code === "price_book_unavailable" ? "Store prices aren't available yet." : null;

export function asQuote(value: unknown): PriceBookQuote | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  if (!text(r.id) || !text(r.key) || !textOrNull(r.storeId) || !textOrNull(r.storeName)) return null;
  if (!text(r.basis) || !BASES.has(r.basis) || !text(r.unit) || !UNITS.has(r.unit)) return null;
  if (!positiveNum(r.amount) || !positiveNum(r.quantity) || (r.gramsPerUnit !== null && !positiveNum(r.gramsPerUnit))) return null;
  if (!text(r.currency) || !/^[A-Z]{3}$/.test(r.currency) || !text(r.source) || !SOURCES.has(r.source)) return null;
  if (!text(r.observedAt) || !text(r.createdAt)) return null;
  return {
    id: r.id, key: r.key, storeId: r.storeId, storeName: r.storeName, basis: r.basis as QuoteBasis,
    amount: r.amount, quantity: r.quantity, unit: r.unit as PriceUnit, gramsPerUnit: r.gramsPerUnit as number | null,
    currency: r.currency, source: r.source as PriceBookQuote["source"], observedAt: r.observedAt, createdAt: r.createdAt,
  };
}

export async function loadPriceBook(h: AccountHandle): Promise<PriceBookState> {
  let res: Response;
  try { res = await accountFetch(h, "/api/shopping/prices", { cache: "no-store" }, { budget: "prefs" }); }
  catch (cause) { if (cause instanceof AccountChanged) throw cause; return { status: "failed", quotes: [] }; }
  if (!res.ok) {
    const code = await readErrorCode(h, res);
    return { status: code === "price_book_unavailable" || code === "recipe_pilot_unavailable" ? "off" : "failed", quotes: [] };
  }
  const body = await accountJson<{ quotes?: unknown }>(h, res);
  if (!Array.isArray(body?.quotes)) return { status: "failed", quotes: [] };
  return { status: "ready", quotes: body.quotes.flatMap((row) => { const q = asQuote(row); return q ? [q] : []; }) };
}

export async function saveQuote(h: AccountHandle, input: QuoteInput): Promise<{ quote: PriceBookQuote; deleted: boolean }> {
  const res = await accountFetch(h, "/api/shopping/prices", jsonInit("POST", input), { budget: "commit" });
  if (!res.ok) throw new ShoppingRequestFailed(unavailableCopy(await readErrorCode(h, res)) ?? "Not saved", res.status);
  const body = await accountJson<{ quote?: unknown; deleted?: unknown }>(h, res);
  const quote = asQuote(body?.quote);
  if (!quote) throw new ShoppingRequestFailed("Not saved", res.status);
  return { quote, deleted: body?.deleted === true };
}

export async function deleteQuote(h: AccountHandle, id: string): Promise<void> {
  const res = await accountFetch(h, `/api/shopping/prices/${encodeURIComponent(id)}`, { method: "DELETE", cache: "no-store" }, { budget: "commit" });
  if (res.ok) return;
  const code = await readErrorCode(h, res);
  if (code === "not_found") return;
  throw new ShoppingRequestFailed(unavailableCopy(code) ?? "Not deleted. Try again.", res.status);
}

export async function loadOverrides(h: AccountHandle): Promise<Map<string, Aisle> | null> {
  let res: Response;
  try { res = await accountFetch(h, "/api/shopping/aisles", { cache: "no-store" }, { budget: "prefs" }); }
  catch (cause) { if (cause instanceof AccountChanged) throw cause; return null; }
  if (!res.ok) { await readErrorCode(h, res); return null; }
  const body = await accountJson<{ overrides?: unknown }>(h, res);
  if (!Array.isArray(body?.overrides)) return null;
  const map = new Map<string, Aisle>();
  for (const r of body.overrides as { nameKey?: unknown; section?: unknown }[]) {
    if (text(r?.nameKey) && text(r?.section) && SECTION_IDS.has(r.section)) map.set(r.nameKey, r.section as Aisle);
  }
  return map;
}

export async function writeOverride(h: AccountHandle, nameKey: string, section: Aisle | null): Promise<void> {
  const res = await accountFetch(h, "/api/shopping/aisles",
    section ? jsonInit("PUT", { nameKey, section }) : jsonInit("DELETE", { nameKey }), { budget: "commit" });
  if (!res.ok) { await readErrorCode(h, res); throw new ShoppingRequestFailed("That move didn't save. Try again.", res.status); }
}
