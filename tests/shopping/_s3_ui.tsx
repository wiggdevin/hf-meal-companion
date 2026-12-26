import { act, fireEvent, screen } from "@testing-library/react";
import { vi } from "vitest";
import type { ShoppingViewProps } from "@/components/ShoppingView";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { defaultShoppingDraft } from "@/lib/shopping/contracts";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { IngredientIdentity, PantryItem, ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";

type N = string | RegExp;
export const USER = "11111111-1111-4111-8111-111111111111";
export const OTHER_USER = "44444444-4444-4444-8444-444444444444";
const DRAFT = defaultShoppingDraft("2026-09-27", "America/Denver");
export const PERIOD: ShoppingPeriod = { id: "p1", userId: "u1", ...DRAFT, planRevision: 1, revision: 1 };
const ID1: IngredientIdentity = { foodRefId: "f1", catalogFoodRevisionId: 1, purchaseState: "raw", variantKey: "plain" };
export const mkLine = (over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: "l1", periodId: "p1", origin: "manual", name: "Beans", identity: null, category: "manual", needGrams: null,
  confirmedStockGrams: null, buyGrams: null, packageGrams: null, purchaseConversionStatus: "unknown",
  sources: [], pinned: false, checked: false, note: null, revision: 1, ...over,
});
export const namedLine = (name: string, over: Partial<ShoppingLine> = {}): ShoppingLine =>
  mkLine({ id: `l-${name}`, periodId: "period-1", name, ...over });
export const mkPlanLine = (over: Partial<ShoppingLine> = {}): ShoppingLine => mkLine({
  origin: "plan", category: "core", identity: ID1, needGrams: 500, buyGrams: 500, purchaseConversionStatus: "known",
  sources: [{ localDate: "2026-09-28", slotId: "dinner", recipeId: "r1", recipeRevisionId: "v1",
    ingredientSeq: 1, batchId: null, requiredGrams: 500 }], ...over,
});
export const mkPeriod = (id: string, startDate: string, endDate: string, title: string | null = null,
  over: Partial<ShoppingPeriod> = {}): ShoppingPeriod => ({
  ...defaultShoppingDraft(startDate, "UTC"), endDate, id, userId: USER,
  revision: 1, planRevision: 1, title, updatedAt: `${startDate}T09:00:00Z`, ...over,
} as ShoppingPeriod);
export const mkWindow = (id: string, start: string, end: string, over: Partial<ShoppingPurchaseWindow> = {}): ShoppingPurchaseWindow =>
  ({ id, periodId: "p1", lineId: "l1", windowStartDate: start, windowEndDate: end, needGrams: 100,
    confirmedStockGrams: 0, buyGrams: null, checked: false, note: null, revision: 1, ...over });
export const mkStore = (placeId: string, name: string, over: Partial<SavedStore> = {}): SavedStore =>
  ({ placeId, name, lat: null, lon: null, aisleOrder: null, suggestedOrder: null, suggestedAt: null, rev: 1, ...over });
export const mkPantry = (over: Partial<PantryItem> = {}): PantryItem =>
  ({ id: "i1", userId: "u1", name: "Peanut butter", identity: ID1, confirmedGrams: 300,
    confirmedAt: "2026-10-01T00:00:00Z", revision: 1, source: "manual", ruleMark: null, ...over });
export const viewActions = (over: Record<string, unknown> = {}) => ({
  patchLine: vi.fn().mockResolvedValue(undefined), patchWindow: vi.fn(async (w: ShoppingPurchaseWindow, checked: boolean) => ({ ...w, checked, revision: w.revision + 1 })),
  confirmPantry: vi.fn().mockResolvedValue(undefined), addItems: vi.fn().mockResolvedValue(undefined),
  removeLine: vi.fn().mockResolvedValue(undefined), ...over,
});
export const viewProps = (over: Partial<ShoppingViewProps> = {}): ShoppingViewProps => ({
  period: PERIOD, lines: [], actions: viewActions(), onStart: vi.fn(), onStore: vi.fn(), onAddFoods: vi.fn(), onKitchen: vi.fn(), ...over,
});
export function held<T>() {
  let resolve!: (v: T) => void; let reject!: (r?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
export function bindReady(userId = USER) {
  window.localStorage.clear(); Element.prototype.scrollIntoView = vi.fn(); unbindAccount();
  const a = bindAccount(userId); markAccountReady(a); return a;
}
export const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
export const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
export const stubJson = (status: number, body: unknown) => {
  const s = vi.fn().mockResolvedValue(jsonRes(body, status)); vi.stubGlobal("fetch", s); return s;
};
export const serveBodies = (...bodies: unknown[]) => {
  const s = vi.fn(); for (const b of bodies) s.mockResolvedValueOnce(jsonRes(b));
  vi.stubGlobal("fetch", s); return s;
};
export const sentCall = (s: ReturnType<typeof vi.fn>, i = 0) => {
  const [url, init] = s.mock.calls[i] as [string, RequestInit];
  return { url, init, body: init?.body ? JSON.parse(String(init.body)) : null };
};
export const errOf = (p: Promise<unknown>) => p.catch((e: unknown) => e);
export const setVisible = () => {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  fireEvent(document, new Event("visibilitychange"));
};
export const btn = (n: N) => screen.getByRole("button", { name: n }) as HTMLButtonElement;
export const qBtn = (n: N) => screen.queryByRole("button", { name: n });
export const fBtn = (n: N) => screen.findByRole("button", { name: n });
export const tab = (n: N) => screen.getByRole("tab", { name: n });
export const chk = (n: N) => screen.getByRole("checkbox", { name: n }) as HTMLInputElement;
export const rgn = (n: N) => screen.getByRole("region", { name: n });
export const dlg = (n: N) => screen.getByRole("dialog", { name: n });
export const lbl = (n: N) => screen.getByLabelText(n) as HTMLInputElement;
export const txt = (n: N) => screen.getByText(n);
export const qTxt = (n: N) => screen.queryByText(n);
export const fTxt = (n: N) => screen.findByText(n);
export const tap = (el: Element) => fireEvent.click(el);
export const clickBtn = (n: N) => tap(btn(n));
export const fill = (n: N, value: string) => fireEvent.change(lbl(n), { target: { value } });
/** The shop's row buttons. A name in "In cart" is on a shut panel, so a test that needs it opens the panel first. */
export const openCart = () => clickBtn(/^In cart/);
