"use client";
import { AccountChanged, accountFetch, accountHandle, accountJson, type AccountHandle } from "@/lib/device/account";
import { jsonInit } from "@/lib/shopping/client-http";
import type { GeocodeResult, PlaceStore } from "@/lib/shopping/contracts";
import { finite } from "@/lib/shopping/shared";

export const PLACES_UNAVAILABLE_COPY = "Store search isn't available right now. You can skip this step.";
export type PlacesFailure = { status: "unavailable" } | { status: "not_found" } | { status: "failed" };
export type GeocodeAnswer = { status: "ok"; place: GeocodeResult } | PlacesFailure;
export type StoresAnswer = { status: "ok"; stores: PlaceStore[] } | PlacesFailure;
type Opts = { account?: AccountHandle; fetchImpl?: typeof fetch };

export const roundCoord = (value: number): number => Math.round(value * 100) / 100;

async function post(path: string, payload: unknown, opts: Opts): Promise<{ ok: true; body: unknown } | PlacesFailure> {
  try {
    const account = opts.account ?? accountHandle();
    const res = await accountFetch(account, path, jsonInit("POST", payload), { budget: "places", fetchImpl: opts.fetchImpl });
    if (res.status === 503) return { status: "unavailable" };
    if (res.status === 404) {
      const body = await accountJson<{ error?: unknown }>(account, res).catch(() => null);
      return body?.error === "recipe_pilot_unavailable" ? { status: "unavailable" } : { status: "not_found" };
    }
    if (!res.ok) return { status: "failed" };
    return { ok: true, body: await accountJson<unknown>(account, res) };
  } catch (error) {
    if (error instanceof AccountChanged) throw error;
    return { status: "failed" };
  }
}

export async function geocodePlace(q: string, country: string, opts: Opts = {}): Promise<GeocodeAnswer> {
  const answer = await post("/api/shopping/places/geocode", { q: q.trim(), country }, opts);
  if (!("ok" in answer)) return answer;
  const body = answer.body as Partial<GeocodeResult> | null;
  return body && finite(body.lat) && finite(body.lon) && typeof body.label === "string"
    ? { status: "ok", place: { lat: body.lat, lon: body.lon, label: body.label } } : { status: "failed" };
}

const validStore = (v: unknown): v is PlaceStore => {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return typeof r.id === "string" && typeof r.name === "string" && r.name.trim().length > 0
    && finite(r.lat) && finite(r.lon) && finite(r.distanceM);
};
export async function nearbyStores(lat: number, lon: number, opts: Opts = {}): Promise<StoresAnswer> {
  const answer = await post("/api/shopping/places/stores", { lat: roundCoord(lat), lon: roundCoord(lon) }, opts);
  if (!("ok" in answer)) return answer;
  const stores = (answer.body as { stores?: unknown } | null)?.stores;
  return Array.isArray(stores) ? { status: "ok", stores: stores.filter(validStore) } : { status: "failed" };
}
