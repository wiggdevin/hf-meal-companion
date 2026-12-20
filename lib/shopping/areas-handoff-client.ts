"use client";
import { accountFetch, accountHandle, accountJson, type AccountHandle } from "@/lib/device/account";
import type { SavedAreaDraft, ShoppingAreaKind, ShoppingSavedArea } from "@/lib/shopping/areas";
import { jsonInit } from "@/lib/shopping/client-http";
import type { NearbyLunchRequest, NearbyLunchResponse } from "@/lib/shopping/nearby-lunch";
import type { HandoffRequest, HandoffSessionRecord, RetailerHandoffPayload } from "@/lib/shopping/retailer-handoff";

async function jsonRequest<T>(path: string, init: RequestInit = {}, budget: "search" | "prefs" | "commit" = "prefs", account?: AccountHandle): Promise<T> {
  const h = account ?? accountHandle();
  const res = await accountFetch(h, path, { cache: "no-store", ...init }, { budget });
  if (!res.ok) {
    let message = `Request failed (${res.status}). Try again.`;
    try {
      const body = await accountJson<{ message?: unknown }>(h, res);
      if (typeof body?.message === "string" && body.message.trim()) message = body.message;
    } catch { /* keep fallback */ }
    throw new Error(message);
  }
  return accountJson<T>(h, res);
}

export const listSavedAreasClient = async (account?: AccountHandle): Promise<ShoppingSavedArea[]> =>
  (await jsonRequest<{ areas: ShoppingSavedArea[] }>("/api/shopping/areas", {}, "search", account)).areas;
export const saveAreaClient = async (draft: SavedAreaDraft, account?: AccountHandle): Promise<ShoppingSavedArea> =>
  (await jsonRequest<{ area: ShoppingSavedArea }>("/api/shopping/areas", jsonInit("POST", draft), "commit", account)).area;
export const deleteSavedAreaClient = async (target: { id?: string; kind?: ShoppingAreaKind }, account?: AccountHandle): Promise<void> => {
  await jsonRequest<{ deleted: true }>("/api/shopping/areas", jsonInit("DELETE", target), "commit", account);
};
export const searchNearbyLunchClient = (request: NearbyLunchRequest, account?: AccountHandle): Promise<NearbyLunchResponse> =>
  jsonRequest<NearbyLunchResponse>("/api/shopping/nearby-lunch", jsonInit("POST", request), "search", account);
export const createRetailerHandoffClient = (request: HandoffRequest, account?: AccountHandle): Promise<{
  session: HandoffSessionRecord; handoff: RetailerHandoffPayload; isOrderReceipt: false;
}> => jsonRequest("/api/shopping/handoff", jsonInit("POST", request), "commit", account);
