import { z } from "zod";
import { accountFetch, accountHandle, accountJson } from "@/lib/device/account";
import { localIsoDate, localIsoDay } from "@/lib/settings/date";
import { SHOP_ITEMS, itemById, type LedgerRow, type Slot } from "@/components/today/care/shop/catalog";
import type { EquipOutcome, PurchaseOutcome, ShopState } from "@/components/today/care/shop/shop-state";

/** Client wrapper for /api/care/* routes; validates every response at the boundary. */
const SLOTS = ["head", "eyes", "hands", "legs", "pin", "care"] as const;
const int = z.number().int(), str = z.string(), rec = z.record(str, str);
const pointsBody = z.object({ balance: int, pending: int, recent: z.array(z.object({
  id: str, kind: z.enum(["day_recorded", "day_complete", "protein_goal", "water_goal", "five_day_week",
    "weigh_in_week", "purchase", "reversal"]),
  delta: int, localDate: str.regex(/^\d{4}-\d{2}-\d{2}$/), status: z.enum(["pending", "settled", "reversed"]), itemId: str.nullish(),
})) });
const shopBody = z.object({
  items: z.array(z.object({ id: str, slot: str, price: int.min(0) })),
  owned: z.array(str), equipped: rec, rev: int.min(0), balance: int,
});
const purchaseBody = z.union([
  z.object({ status: z.enum(["applied", "existing"]), receipt: z.object({ actionId: str, itemId: str, price: int, balance: int }) }),
  z.object({ status: z.enum(["unknown_item", "owned", "action_conflict"]) }),
  z.object({ status: z.literal("insufficient"), short: int }),
]);
const equipBody = z.object({ status: z.enum(["ok", "conflict", "not_owned", "wrong_slot"]), equipped: rec, rev: int.min(0) });
const awardsBody = z.object({ accolades: z.array(z.object({ key: str, earnedAt: z.iso.datetime({ offset: true }),
  evidence: z.object({ day: z.iso.date() }).nullable().catch(null) })) });
const messagesBody = z.object({ messages: z.array(z.object({ id: str, type: str, payload: z.unknown(), createdAt: str })) });

export type CareShopSnapshot = { state: ShopState; prices: Record<string, number> };
export type CareMessageRow = z.infer<typeof messagesBody>["messages"][number];

async function call<T>(url: string, init: RequestInit, budget: "prefs" | "commit", schema: z.ZodType<T>): Promise<T | "failed"> {
  try {
    const h = accountHandle(), res = await accountFetch(h, url, init, { budget });
    if (!res.ok) return "failed";
    const parsed = schema.safeParse(await accountJson(h, res));
    return parsed.success ? parsed.data : "failed";
  } catch { return "failed"; }
}
const getJson = <T,>(url: string, schema: z.ZodType<T>) =>
  call(url, { headers: { accept: "application/json" }, cache: "no-store" }, "prefs", schema);
const postJson = <T,>(url: string, body: unknown, schema: z.ZodType<T>) =>
  call(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, "commit", schema);
const today = () => encodeURIComponent(localIsoDate(new Date()));
const knownEquipped = (eq: Record<string, string>) => Object.fromEntries(
  Object.entries(eq).filter(([s, id]) => (SLOTS as readonly string[]).includes(s) && itemById(id)?.slot === s),
) as Partial<Record<Slot, string>>;

export async function readCareShop(): Promise<CareShopSnapshot | "failed"> {
  const points = await getJson(`/api/care/points?date=${today()}`, pointsBody);
  if (points === "failed") return "failed";
  const shop = await getJson("/api/care/shop", shopBody);
  if (shop === "failed") return "failed";
  const prices = Object.fromEntries(shop.items.filter((i) => itemById(i.id)?.slot === i.slot).map((i) => [i.id, i.price]));
  const ledger: LedgerRow[] = points.recent.map((r) => ({ ...r, itemId: r.itemId ?? undefined }));
  return { prices, state: { balance: shop.balance, owned: shop.owned.filter((id) => itemById(id)),
    equipped: knownEquipped(shop.equipped), rev: shop.rev, receipts: {}, ledger } };
}
export async function purchaseCareItem(state: ShopState, itemId: string, actionId: string): Promise<PurchaseOutcome | "failed"> {
  const ans = await postJson(`/api/care/purchase?date=${today()}`, { itemId, actionId }, purchaseBody);
  if (ans === "failed") return "failed";
  if (ans.status === "insufficient") return { ok: false, code: "insufficient", short: ans.short };
  if (ans.status !== "applied" && ans.status !== "existing") return { ok: false, code: ans.status };
  const r = ans.receipt;
  return { ok: true, replay: ans.status === "existing", receipt: r, state: { ...state, balance: r.balance,
    owned: state.owned.includes(r.itemId) ? state.owned : [...state.owned, r.itemId], receipts: { ...state.receipts, [r.actionId]: r } } };
}
export async function equipCareItem(state: ShopState, slot: Slot, itemId: string | null): Promise<EquipOutcome | "failed" | "conflict"> {
  const ans = await postJson("/api/care/equip", { slot, itemId, rev: state.rev }, equipBody);
  if (ans === "failed" || ans.status === "conflict") return ans === "failed" ? "failed" : "conflict";
  return ans.status === "ok" ? { ok: true, state: { ...state, equipped: knownEquipped(ans.equipped), rev: ans.rev } }
    : { ok: false, code: ans.status };
}
export const readCareMessages = async (): Promise<CareMessageRow[] | "failed"> => {
  const ans = await getJson(`/api/care/messages?unread=1&date=${today()}`, messagesBody);
  return ans === "failed" ? ans : ans.messages;
};
export const markCareMessage = async (id: string, action: "read" | "dismiss") => {
  await postJson(`/api/care/messages/${encodeURIComponent(id)}/${action}`, {}, z.unknown());
};
/** The awards of the account and the day of each: the day that earned it where the server knows it, else the day it was given. */
export const readAwards = async (): Promise<Record<string, string> | "failed"> => {
  const ans = await getJson(`/api/care/accolades?date=${today()}`, awardsBody);
  return ans === "failed" ? ans : Object.fromEntries(ans.accolades.map((a) => [a.key, a.evidence?.day ?? localIsoDay(a.earnedAt)]));
};
export const markAccoladesSeen = async (keys: string[]) => {
  if (keys.length) await postJson("/api/care/accolades/seen", { keys }, z.unknown());
};
export const offeredItems = (prices: Record<string, number>) =>
  SHOP_ITEMS.filter((item) => prices[item.id] !== undefined).map((item) => ({ ...item, price: prices[item.id] }));
