"use client";

import { accountFetch, accountHandle, accountJson, type AccountHandle } from "@/lib/device/account";
import type { SavedAreaDraft, ShoppingAreaKind, ShoppingSavedArea } from "@/lib/shopping/areas";
import type { NearbyLunchRequest, NearbyLunchResponse } from "@/lib/shopping/nearby-lunch";
import type {
  HandoffRequest,
  HandoffSessionRecord,
  RetailerHandoffPayload,
} from "@/lib/shopping/retailer-handoff";

async function jsonRequest<T>(
  path: string,
  init: RequestInit = {},
  budget: "search" | "prefs" | "commit" = "prefs",
  account?: AccountHandle,
): Promise<T> {
  const h = account ?? accountHandle();
  const res = await accountFetch(h, path, { cache: "no-store", ...init }, { budget });
  if (!res.ok) {
    let message = `Request failed (${res.status}). Try again.`;
    try {
      const body = await accountJson<{ message?: unknown }>(h, res);
      if (typeof body?.message === "string" && body.message.trim()) message = body.message;
    } catch {
      // Keep fallback message.
    }
    throw new Error(message);
  }
  return accountJson<T>(h, res);
}

export async function listSavedAreasClient(account?: AccountHandle): Promise<ShoppingSavedArea[]> {
  const res = await jsonRequest<{ areas: ShoppingSavedArea[] }>("/api/shopping/areas", {}, "search", account);
  return res.areas;
}

export async function saveAreaClient(
  draft: SavedAreaDraft,
  account?: AccountHandle,
): Promise<ShoppingSavedArea> {
  const res = await jsonRequest<{ area: ShoppingSavedArea }>(
    "/api/shopping/areas",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(draft),
    },
    "commit",
    account,
  );
  return res.area;
}

export async function deleteSavedAreaClient(
  target: { id?: string; kind?: ShoppingAreaKind },
  account?: AccountHandle,
): Promise<void> {
  await jsonRequest<{ deleted: true }>(
    "/api/shopping/areas",
    {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(target),
    },
    "commit",
    account,
  );
}

export async function searchNearbyLunchClient(
  request: NearbyLunchRequest,
  account?: AccountHandle,
): Promise<NearbyLunchResponse> {
  return jsonRequest<NearbyLunchResponse>(
    "/api/shopping/nearby-lunch",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
    },
    "search",
    account,
  );
}

export async function createRetailerHandoffClient(
  request: HandoffRequest,
  account?: AccountHandle,
): Promise<{ session: HandoffSessionRecord; handoff: RetailerHandoffPayload; isOrderReceipt: false }> {
  return jsonRequest<{ session: HandoffSessionRecord; handoff: RetailerHandoffPayload; isOrderReceipt: false }>(
    "/api/shopping/handoff",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
    },
    "commit",
    account,
  );
}
