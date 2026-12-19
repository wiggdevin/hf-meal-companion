"use client";
import { signAndUpload } from "@/lib/capture-client";
import { AccountChanged, accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import type { Budget } from "@/lib/fetch-with-deadline";
import { jsonInit } from "@/lib/shopping/client-http";
import { withRuleMarks } from "@/lib/shopping/rule-mark-wire";
import { refreshShoppingFocus } from "@/lib/shopping/focus-client";
import type { PantryItem } from "@/lib/shopping/types";

export class PantryPhotoError extends Error {}
export type FailedPantryPhotoItem = { name: string; status: number; code: string; message: string };
export type PantryPhotoConfirmItem = { name: string; grams: number | null };

async function post<T>(h: AccountHandle, path: string, body: unknown, budget: Budget): Promise<T> {
  let res: Response;
  try { res = await accountFetch(h, path, jsonInit("POST", body), { budget }); }
  catch (e) { if (e instanceof AccountChanged) throw e; throw new PantryPhotoError("That took too long. Try again."); }
  const json = await accountJson<{ message?: string } & Partial<T>>(h, res).catch(() => null);
  if (!res.ok || !json) throw new PantryPhotoError(json?.message ?? "Couldn’t read that. Try again.");
  return json as T;
}
export async function uploadPantryPhoto(h: AccountHandle, photo: Blob): Promise<string> {
  const uploaded = await signAndUpload("image", photo, fetch, { account: h });
  if (uploaded.kind === "failed") throw new PantryPhotoError(uploaded.outcome.message);
  return uploaded.path;
}
export const draftPantryPhoto = async (h: AccountHandle, mediaPath: string): Promise<string[]> =>
  (await post<{ items: string[] }>(h, "/api/pantry/photo", { mediaPath }, "propose")).items;

export async function confirmPantryPhoto(h: AccountHandle, requestId: string, items: readonly PantryPhotoConfirmItem[]) {
  const result = await post<{ items: PantryItem[]; failed: FailedPantryPhotoItem[] }>(
    h, "/api/pantry/photo/confirm", { requestId, items }, "commit");
  void refreshShoppingFocus(h, true);
  return { items: withRuleMarks(result.items), failed: result.failed ?? [] };
}
