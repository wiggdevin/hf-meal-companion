import { accountFetch, accountHandle, accountJson, type AccountHandle } from "@/lib/device/account";
import { ShoppingRequestFailed, ShoppingStaleRevision } from "@/lib/shopping-client";
import { jsonInit } from "@/lib/shopping/client-http";
import { money } from "@/lib/shopping/shared";
import type { PriceMode, ShoppingPeriod } from "@/lib/shopping/types";

const periodPath = (id: string) => `/api/shopping/periods/${encodeURIComponent(id)}`;
async function send<T>(path: string, method: "PATCH" | "DELETE", value: unknown, h: AccountHandle = accountHandle()): Promise<T> {
  const res = await accountFetch(h, path, jsonInit(method, value), { budget: "commit" });
  if (!res.ok) {
    if (res.status === 409) throw new ShoppingStaleRevision();
    throw new ShoppingRequestFailed(res.status === 404 ? "This list is gone. Refresh your lists." : `That didn't save (${res.status}). Try again.`, res.status);
  }
  return accountJson<T>(h, res);
}
const patchPeriodField = async (id: string, expectedRevision: number, requestId: string, patch: Record<string, unknown>, h?: AccountHandle) =>
  (await send<{ period: ShoppingPeriod }>(periodPath(id), "PATCH", { expectedRevision, requestId, patch }, h)).period;

export const renameShoppingPeriod = (id: string, title: string | null, expectedRevision: number, requestId: string, h?: AccountHandle) =>
  patchPeriodField(id, expectedRevision, requestId, { title: title === null ? null : title.trim() || null }, h);
export const setShoppingPeriodCurrency = (id: string, currency: string, expectedRevision: number, requestId: string, h?: AccountHandle) =>
  patchPeriodField(id, expectedRevision, requestId, { currency: currency.trim().toUpperCase() }, h);
export const setShoppingPeriodPriceMode = (id: string, priceMode: PriceMode, expectedRevision: number, requestId: string, h?: AccountHandle) =>
  patchPeriodField(id, expectedRevision, requestId, { priceMode }, h);
export const setShoppingPeriodBudget = (id: string, budgetAmount: number | null, expectedRevision: number, requestId: string, h?: AccountHandle) =>
  patchPeriodField(id, expectedRevision, requestId, { budgetAmount: budgetAmount === null ? null : money(budgetAmount) }, h);
export async function deleteShoppingPeriod(id: string, expectedRevision: number, requestId: string, h?: AccountHandle): Promise<void> {
  await send<{ deleted: true }>(periodPath(id), "DELETE", { expectedRevision, requestId }, h);
}
