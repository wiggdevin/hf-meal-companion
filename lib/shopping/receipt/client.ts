"use client";
/** The phone's side of receipts: read a photo, save the checked lines, and take them back. */
import { signAndUpload } from "@/lib/capture-client";
import { AccountChanged, accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import type { Budget } from "@/lib/fetch-with-deadline";
import { jsonInit } from "@/lib/shopping/client-http";
import type { ReceiptDraft, ReceiptKept, ReceiptSaved, ReceiptToSave } from "@/lib/shopping/receipt/read";

/** Its message is for the person. */
export class ReceiptError extends Error { constructor(message: string, readonly status: number | null = null) { super(message); } }
const BASE = "/api/shopping/receipts", SLOW = "That took too long. Check your connection and try again.";

async function ask<T>(h: AccountHandle, path: string, init: RequestInit, budget: Budget): Promise<T> {
  let res: Response;
  try { res = await accountFetch(h, path, { cache: "no-store", ...init }, { budget }); }
  catch (e) { if (e instanceof AccountChanged) throw e; throw new ReceiptError(SLOW); }
  const body = await accountJson<(Partial<T> & { message?: string }) | null>(h, res).catch((e) => { if (e instanceof AccountChanged) throw e; return null; });
  if (res.status === 429) throw new ReceiptError("That is a lot at once. Wait a while, then try again.");
  if (!res.ok || !body) throw new ReceiptError(body?.message ?? "That didn't work. Try again.", res.status);
  return body as T;
}
/** Sends the photo, and answers with what it says. The server deletes the photo, also when it cannot read it. */
export async function readReceipt(h: AccountHandle, photo: Blob, today: string): Promise<ReceiptDraft> {
  const sent = await signAndUpload("image", photo, fetch, { account: h });
  if (sent.kind === "failed") throw new ReceiptError("Your photo was not sent. Check your connection and try again.");
  return ask(h, BASE, jsonInit("POST", { mediaPath: sent.path, agreed: true, today }), "coach");
}
export const saveReceipt = (h: AccountHandle, receipt: ReceiptToSave) => ask<ReceiptSaved>(h, BASE, jsonInit("PUT", receipt), "commit");
export const listReceipts = async (h: AccountHandle) => (await ask<{ receipts: ReceiptKept[] }>(h, BASE, {}, "prefs")).receipts;
export const shareReceipts = async (h: AccountHandle, shared: boolean) => { await ask(h, BASE, jsonInit("PATCH", { shared }), "commit"); };
/** Done also when there is no such receipt: it never got through, or it is gone already. */
export const removeReceipt = async (h: AccountHandle, receiptId: string) => {
  await ask(h, `${BASE}/${receiptId}`, { method: "DELETE" }, "commit").catch((e) => { if (!(e instanceof ReceiptError && e.status === 404)) throw e; });
};
export type ReceiptPort = { read: typeof readReceipt; save: typeof saveReceipt; list: typeof listReceipts; share: typeof shareReceipts; remove: typeof removeReceipt };
export const RECEIPTS: ReceiptPort = { read: readReceipt, save: saveReceipt, list: listReceipts, share: shareReceipts, remove: removeReceipt };
