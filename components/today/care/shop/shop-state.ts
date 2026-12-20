import { itemById, type LedgerRow, type Slot } from "@/components/today/care/shop/catalog";

/** Pure shop transition rules matching the server's care purchase/equip contract. */
export type Receipt = { actionId: string; itemId: string; price: number; balance: number };
export type ShopState = {
  balance: number; owned: readonly string[]; equipped: Readonly<Partial<Record<Slot, string>>>;
  rev: number; receipts: Readonly<Record<string, Receipt>>; ledger: readonly LedgerRow[];
};
export type PurchaseOutcome =
  | { ok: true; state: ShopState; receipt: Receipt; replay: boolean }
  | { ok: false; code: "unknown_item" | "owned" | "action_conflict" }
  | { ok: false; code: "insufficient"; short: number };
export type EquipOutcome = { ok: true; state: ShopState } | { ok: false; code: "not_owned" | "wrong_slot" | "not_wearable" };

export function purchase(state: ShopState, itemId: string, actionId: string, localDate: string): PurchaseOutcome {
  const prior = state.receipts[actionId];
  if (prior) return prior.itemId === itemId ? { ok: true, state, receipt: prior, replay: true } : { ok: false, code: "action_conflict" };
  const item = itemById(itemId);
  if (!item) return { ok: false, code: "unknown_item" };
  if (state.owned.includes(itemId)) return { ok: false, code: "owned" };
  if (state.balance < item.price) return { ok: false, code: "insufficient", short: item.price - state.balance };
  const receipt: Receipt = { actionId, itemId, price: item.price, balance: state.balance - item.price };
  const row: LedgerRow = { id: `buy-${actionId}`, kind: "purchase", delta: -item.price, localDate, status: "settled", itemId };
  return { ok: true, replay: false, receipt, state: { ...state, balance: receipt.balance, owned: [...state.owned, itemId],
    receipts: { ...state.receipts, [actionId]: receipt }, ledger: [row, ...state.ledger] } };
}

export function equip(state: ShopState, slot: Slot, itemId: string | null): EquipOutcome {
  if (itemId === null) {
    if (!state.equipped[slot]) return { ok: true, state };
    const equipped = { ...state.equipped }; delete equipped[slot];
    return { ok: true, state: { ...state, equipped, rev: state.rev + 1 } };
  }
  const item = itemById(itemId);
  if (!item || !state.owned.includes(itemId)) return { ok: false, code: "not_owned" };
  if (item.slot === "care" || slot === "care") return { ok: false, code: "not_wearable" };
  if (item.slot !== slot) return { ok: false, code: "wrong_slot" };
  if (state.equipped[slot] === itemId) return { ok: true, state };
  return { ok: true, state: { ...state, equipped: { ...state.equipped, [slot]: itemId }, rev: state.rev + 1 } };
}

export const pendingSeeds = (state: ShopState): number =>
  state.ledger.reduce((sum, row) => (row.status === "pending" ? sum + row.delta : sum), 0);
export const seeds = (n: number): string => `${n.toLocaleString("en-US")} ${n === 1 ? "Seed" : "Seeds"}`;
