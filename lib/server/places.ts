import "server-only";
/** Store search via fixed OSM Nominatim/Overpass origins (in-memory cache, 2-decimal coords, status-only logs). */
import { z } from "zod";
import { APP_NAME } from "@/lib/brand";
import { HttpError } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import type { GeocodeResult, PlaceStore } from "@/lib/shopping/contracts";
import { inNorthAmerica } from "@/lib/shopping/distance";

export const NOMINATIM_ORIGIN = "https://nominatim.openstreetmap.org";
export const OVERPASS_ORIGIN = "https://overpass-api.de";
export const NOMINATIM_BUDGET_MS = 6_000;
export const OVERPASS_BUDGET_MS = 9_000;
export const STORE_RADIUS_M = 4_000;
export const STORE_RETRY_RADIUS_M = 8_000;
export const STORE_RETRY_BELOW = 3;
export const STORE_MAX = 25;
export const GROCERY_SHOPS = ["supermarket", "grocery", "greengrocer", "health_food", "butcher", "deli"] as const;
/** Stores with a full grocery floor that the map files under another kind of shop. */
export const BIG_BOX = ["Costco", "Sam's Club", "BJ's Wholesale", "Walmart", "Target"] as const;
/** Places kept for full grocery stores first, so a street of delis never crowds them off the map. */
export const FULL_STORES_FIRST = 15;
export const PLACES_UNAVAILABLE_MESSAGE = "Store search isn't available right now. You can skip this step.";
export const NOMINATIM_WINDOW_S = 2;
/** Send only in the first 0.9 s of a 2 s window so consecutive calls stay >= 1.1 s apart across boundaries. */
export const NOMINATIM_SEND_BEFORE_MS = 900;
/** Overpass truncates by id rather than distance; cap high so the 25 nearest are picked locally. */
export const OVERPASS_OUT_MAX = 400;
const MIN_RETRY_MS = 1_500;

export class PlacesUnavailable extends HttpError {
  constructor() { super(503, "places_unavailable", PLACES_UNAVAILABLE_MESSAGE); }
}
export type PlacesEnv = { VERCEL_PROJECT_PRODUCTION_URL?: string; [name: string]: string | undefined };
export type PlacesDeps = {
  fetch?: typeof fetch; env?: PlacesEnv; nominatimMs?: number; overpassMs?: number;
  sleep?: (ms: number) => Promise<void>; now?: () => number; cache?: PlacesCache | null;
};
export class PlacesCache {
  private rows = new Map<string, { at: number; value: unknown }>();
  constructor(private readonly ttlMs = 60 * 60_000, private readonly max = 500, private readonly now: () => number = Date.now) {}
  get<T>(key: string): T | undefined {
    const row = this.rows.get(key);
    if (!row) return undefined;
    if (this.now() - row.at > this.ttlMs) { this.rows.delete(key); return undefined; }
    return row.value as T;
  }
  set(key: string, value: unknown): void {
    this.rows.delete(key);
    this.rows.set(key, { at: this.now(), value });
    while (this.rows.size > this.max) this.rows.delete(this.rows.keys().next().value as string);
  }
}
const shared = new PlacesCache();
const cacheOf = (d: PlacesDeps): PlacesCache | null => (d.cache !== undefined ? d.cache : d.fetch ? null : shared);
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
function fail(msg: string): never { console.warn(`[places] ${msg}`); throw new PlacesUnavailable(); }
const notFound = () => new HttpError(404, "place_not_found", "We couldn't find that place. Try a ZIP code or a nearby city.");
const validPoint = (lat: number, lon: number) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

export function placesUserAgent(env: PlacesEnv = process.env): string | null {
  const raw = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const host = raw?.replace(/^https?:\/\//i, "").replace(/\/.*$/, "") ?? "";
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/i.test(host) ? `${APP_NAME}/1.0 (+https://${host.toLowerCase()})` : null;
}
const requireAgent = (deps: PlacesDeps): string =>
  placesUserAgent(deps.env ?? process.env) ?? fail("no production URL for the User-Agent; not calling");

export const round2 = (value: number): number => Math.round(value * 100) / 100;
export const countryCode = (value: unknown): string | null =>
  typeof value === "string" && /^[A-Za-z]{2}$/.test(value.trim()) ? value.trim().toUpperCase() : null;
const POSTAL_RE: Record<string, RegExp> = {
  US: /^\d{5}(-\d{4})?$/, CA: /^[A-Z]\d[A-Z] ?\d[A-Z]\d$/i,
  GB: /^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$/i, NL: /^\d{4} ?[A-Z]{2}$/i,
};
export function isPostalCode(text: string, country: string): boolean {
  const v = text.trim();
  return country === "US" ? POSTAL_RE.US.test(v)
    : /^\d{3,7}([ -]\d{2,4})?$/.test(v) || (POSTAL_RE[country]?.test(v) ?? false);
}
export function geocodeUrl(q: string, country: string): string {
  const params = new URLSearchParams({ format: "jsonv2", limit: "1", addressdetails: "0" });
  params.set(isPostalCode(q, country) ? "postalcode" : "q", q.trim());
  params.set("countrycodes", country.toLowerCase());
  return `${NOMINATIM_ORIGIN}/search?${params.toString()}`;
}
const NominatimHits = z.array(z.object({
  lat: z.union([z.string(), z.number()]), lon: z.union([z.string(), z.number()]), display_name: z.string().optional(),
}).passthrough());
const OverpassBody = z.object({ elements: z.array(z.object({
  type: z.string(), id: z.number(), lat: z.number().optional(), lon: z.number().optional(),
  center: z.object({ lat: z.number(), lon: z.number() }).optional(), tags: z.record(z.string(), z.string()).optional(),
}).passthrough()) }).passthrough();
const shortLabel = (name: string | undefined, fallback: string): string =>
  ((name ?? "").split(",").map((p) => p.trim()).filter(Boolean).slice(0, 2).join(", ") || fallback).slice(0, 120);

async function withBudget<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try { return await run(controller.signal); } finally { clearTimeout(timer); }
}
async function appSlot(service: "nominatim" | "overpass", sleep: (ms: number) => Promise<void>, now = Date.now): Promise<void> {
  const windowMs = service === "nominatim" ? NOMINATIM_WINDOW_S * 1_000 : 1_000;
  const untilNext = () => windowMs - (now() % windowMs);
  for (let attempt = 0; ; attempt += 1) {
    try {
      // Literal keys terminated by `;` so ratelimit-call-sites static review parses both separately.
      let resetAt: number | null | undefined;
      if (service === "nominatim") resetAt = await enforceRateLimit("places:nominatim", 1, NOMINATIM_WINDOW_S);
      else resetAt = await enforceRateLimit("places:overpass", 2, 1);
      if (service === "overpass") return;
      const position = typeof resetAt === "number" ? now() - (resetAt - windowMs) : windowMs - untilNext();
      const waitMs = typeof resetAt === "number" ? Math.max(0, resetAt - now()) : untilNext();
      if (position >= 0 && position < NOMINATIM_SEND_BEFORE_MS) return;
      if (attempt > 0) fail(`${service} late in its window (app limit)`);
      await sleep(waitMs);
    } catch (error) {
      if (error instanceof HttpError && error.status === 429) {
        if (attempt === 0) { await sleep(untilNext()); continue; }
        fail(`${service} status 429 (app limit)`);
      }
      throw error;
    }
  }
}
async function upstream(service: "nominatim" | "overpass", fetcher: typeof fetch, url: string,
  init: RequestInit, signal: AbortSignal): Promise<unknown> {
  let response: Response;
  try { response = await fetcher(url, { ...init, signal, redirect: "error", cache: "no-store" }); }
  catch { return fail(`${service} ${signal.aborted ? "timeout" : "network error"}`); }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return fail(`${service} status ${response.status}`);
  }
  try { return await response.json(); }
  catch { return fail(`${service} ${signal.aborted ? "timeout" : "malformed answer"}`); }
}

export async function geocodePlace(q: string, country: string, deps: PlacesDeps = {}): Promise<GeocodeResult> {
  const code = countryCode(country);
  if (!code) throw new HttpError(400, "country_required", "Pick a country first.");
  const text = q.trim();
  if (!text || text.length > 120) throw new HttpError(400, "bad_request", "Enter an area, city or ZIP code.");
  const agent = requireAgent(deps);
  const cache = cacheOf(deps);
  const key = `geo|${code}|${text.toLowerCase().replace(/\s+/g, " ")}`;
  const cached = cache?.get<GeocodeResult | "none">(key);
  if (cached === "none") throw notFound();
  if (cached) return cached;
  await appSlot("nominatim", deps.sleep ?? wait, deps.now);
  const body = await withBudget(deps.nominatimMs ?? NOMINATIM_BUDGET_MS, (signal) =>
    upstream("nominatim", deps.fetch ?? fetch, geocodeUrl(text, code), {
      method: "GET", headers: { "user-agent": agent, accept: "application/json", "accept-language": "en" },
    }, signal));
  const hits = NominatimHits.safeParse(body);
  if (!hits.success) fail("nominatim malformed answer");
  const hit = hits.data[0];
  const lat = hit ? Number(hit.lat) : NaN;
  const lon = hit ? Number(hit.lon) : NaN;
  if (!hit || !validPoint(lat, lon)) { cache?.set(key, "none"); throw notFound(); }
  const place = { lat: round2(lat), lon: round2(lon), label: shortLabel(hit.display_name, text) };
  cache?.set(key, place);
  return place;
}
const ReverseHit = z.object({ address: z.object({ country_code: z.string().optional(), "ISO3166-2-lvl4": z.string().optional() }).passthrough() }).passthrough();
/** The two letters of the US state at a point ("CO"), "outside" in another country, or null when the map does not say. */
export async function usStateAt(latIn: number, lonIn: number, deps: PlacesDeps = {}): Promise<string | null> {
  if (!validPoint(latIn, lonIn)) throw new HttpError(400, "bad_request", "Check the map point.");
  const agent = requireAgent(deps), lat = round2(latIn), lon = round2(lonIn), cache = cacheOf(deps), key = `state|${lat}|${lon}`;
  const cached = cache?.get<string>(key);
  if (cached) return cached;
  await appSlot("nominatim", deps.sleep ?? wait, deps.now);
  // Zoom 5 is the state: nothing finer is asked for.
  const params = new URLSearchParams({ format: "jsonv2", lat: String(lat), lon: String(lon), zoom: "5", addressdetails: "1" });
  const body = await withBudget(deps.nominatimMs ?? NOMINATIM_BUDGET_MS, (signal) =>
    upstream("nominatim", deps.fetch ?? fetch, `${NOMINATIM_ORIGIN}/reverse?${params.toString()}`, {
      method: "GET", headers: { "user-agent": agent, accept: "application/json", "accept-language": "en" },
    }, signal));
  const hit = ReverseHit.safeParse(body), address = hit.success ? hit.data.address : null;
  const state = !address?.country_code ? null : address.country_code !== "us" ? "outside" : /^US-([A-Z]{2})$/.exec(address["ISO3166-2-lvl4"] ?? "")?.[1] ?? null;
  if (state) cache?.set(key, state);
  return state;
}
/** The big-box names are grocery stores in North America. Elsewhere, Target sells clothes and home goods. */
export const storesQuery = (lat: number, lon: number, radius: number): string =>
  `[out:json][timeout:8];(nwr["shop"~"^(${GROCERY_SHOPS.join("|")})$"]["name"](around:${radius},${lat},${lon});`
  + (inNorthAmerica(lat, lon) ? `nwr["shop"~"^(wholesale|department_store)$"]["name"~"^(${BIG_BOX.join("|")})"](around:${radius},${lat},${lon});` : "")
  + `);out center ${OVERPASS_OUT_MAX};`;
export function distanceM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((bLat - aLat) * rad) / 2) ** 2
    + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(((bLon - aLon) * rad) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** Named stores nearest first, collapsing duplicate node+building rows within 75 m. */
export function storesFrom(body: unknown, lat: number, lon: number, radius: number): PlaceStore[] {
  const parsed = OverpassBody.safeParse(body);
  if (!parsed.success) fail("overpass malformed answer");
  const rows: PlaceStore[] = [];
  for (const el of parsed.data.elements) {
    const name = el.tags?.name?.trim();
    const at = el.center ?? (el.lat !== undefined && el.lon !== undefined ? { lat: el.lat, lon: el.lon } : null);
    if (!name || !at || !Number.isFinite(at.lat) || !Number.isFinite(at.lon)) continue;
    const distance = Math.round(distanceM(lat, lon, at.lat, at.lon));
    if (distance <= radius) {
      rows.push({ id: `${el.type}/${el.id}`, name: name.slice(0, 120),
        lat: Math.round(at.lat * 1e5) / 1e5, lon: Math.round(at.lon * 1e5) / 1e5, distanceM: distance,
        full: el.tags?.shop === "supermarket" || el.tags?.shop === "wholesale" || el.tags?.shop === "department_store" });
    }
  }
  rows.sort((a, b) => a.distanceM - b.distanceM || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const kept: PlaceStore[] = [];
  const ids = new Set<string>();
  for (const row of rows) {
    if (ids.has(row.id) || kept.some((o) => o.name.toLowerCase() === row.name.toLowerCase()
      && distanceM(o.lat, o.lon, row.lat, row.lon) < 75)) continue;
    ids.add(row.id); kept.push(row);
  }
  const first = new Set(kept.filter((s) => s.full).slice(0, FULL_STORES_FIRST));
  for (const s of kept) if (first.size < STORE_MAX) first.add(s);
  return kept.filter((s) => first.has(s));
}
export async function nearbyStores(latIn: number, lonIn: number, deps: PlacesDeps = {}): Promise<PlaceStore[]> {
  if (!validPoint(latIn, lonIn)) throw new HttpError(400, "bad_request", "Check the map point.");
  const agent = requireAgent(deps);
  const [lat, lon] = [round2(latIn), round2(lonIn)];
  const cache = cacheOf(deps);
  const key = `stores|${lat}|${lon}`;
  const cached = cache?.get<PlaceStore[]>(key);
  if (cached) return cached;
  const budgetMs = deps.overpassMs ?? OVERPASS_BUDGET_MS;
  const startedAt = Date.now();
  const keep = (stores: PlaceStore[]) => { cache?.set(key, stores); return stores; };
  return withBudget(budgetMs, async (signal) => {
    const ask = async (radius: number) => {
      await appSlot("overpass", deps.sleep ?? wait);
      return storesFrom(await upstream("overpass", deps.fetch ?? fetch, `${OVERPASS_ORIGIN}/api/interpreter`, {
        method: "POST",
        headers: { "user-agent": agent, accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ data: storesQuery(lat, lon, radius) }).toString(),
      }, signal), lat, lon, radius);
    };
    const near = await ask(STORE_RADIUS_M);
    if (near.length >= STORE_RETRY_BELOW || budgetMs - (Date.now() - startedAt) < Math.min(MIN_RETRY_MS, budgetMs / 2)) {
      return keep(near);
    }
    try { const wide = await ask(STORE_RETRY_RADIUS_M); return keep(wide.length >= near.length ? wide : near); }
    catch (error) {
      // Failed wider retry returns the first answer uncached so the next call retries.
      if (error instanceof PlacesUnavailable) return near;
      throw error;
    }
  });
}
