const MILE_M = 1609.344;
/** A distance as people in the country say it: miles in the US and UK, metres and kilometres elsewhere. */
export function distanceLabel(metres: number, country?: string | null): string {
  if (!Number.isFinite(metres) || metres < 0) return "";
  if (country === "US" || country === "GB") return `${Math.max(0.1, metres / MILE_M).toFixed(1)} mi`;
  return metres < 1000 ? `${Math.max(10, Math.round(metres / 10) * 10)} m` : `${(metres / 1000).toFixed(1)} km`;
}
/** The United States, Canada and Mexico, roughly. For a place whose country nobody told the app. */
export const inNorthAmerica = (lat: number, lon: number) => lat > 14 && lon < -50;
const RAD = Math.PI / 180;
export type Spot = { lat: number; lon: number };
export function metresBetween(a: Spot, b: Spot): number {
  const h = Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2
    + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lon - a.lon) * RAD) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
