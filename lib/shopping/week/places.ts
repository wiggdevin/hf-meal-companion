"use client";
/** Where to look for stores: the area kept on this phone, the phone's own location, and the two place searches. */
import { geocodePlace, nearbyStores, roundCoord, type GeocodeAnswer, type StoresAnswer } from "@/lib/shopping/places-client";

export type Located = { lat: number; lon: number } | "denied" | null;
export type PlacesPort = {
  geocode: (q: string, country: string) => Promise<GeocodeAnswer>;
  stores: (lat: number, lon: number) => Promise<StoresAnswer>;
  /** "denied" when the person said no, null when the phone has no location to give. */
  locate: () => Promise<Located>;
};
export const COUNTRIES = ["US", "CA", "GB", "IE", "AU", "NZ"] as const;
export const AREA_MAX = 120;
const areaKey = (userId: string) => `shopping-build-area:${userId}`;
const countryKey = (userId: string) => `shopping-build-country:${userId}`;
const oldAreaKey = (userId: string) => `shopping-location:${userId}`;

export function savedArea(userId: string): string {
  try { return window.localStorage.getItem(areaKey(userId)) ?? window.localStorage.getItem(oldAreaKey(userId)) ?? ""; }
  catch { return ""; }
}
/** The country picked with the area, for an account that has none in its settings. */
export function savedCountry(userId: string): string | null {
  try { const code = window.localStorage.getItem(countryKey(userId)); return COUNTRIES.find((c) => c === code) ?? null; }
  catch { return null; }
}
export function saveArea(userId: string, area: string, country: string): void {
  try {
    window.localStorage.setItem(areaKey(userId), area.trim().slice(0, AREA_MAX));
    window.localStorage.setItem(countryKey(userId), country);
  } catch { /* Storage is optional. */ }
}
const locate = () => new Promise<Located>((resolve) => {
  if (typeof navigator === "undefined" || !navigator.geolocation) { resolve(null); return; }
  navigator.geolocation.getCurrentPosition(
    (p) => resolve({ lat: roundCoord(p.coords.latitude), lon: roundCoord(p.coords.longitude) }),
    (e) => resolve(e.code === 1 ? "denied" : null),
    { enableHighAccuracy: false, maximumAge: 600_000, timeout: 10_000 });
});
export const PLACES: PlacesPort = { geocode: geocodePlace, stores: nearbyStores, locate };
