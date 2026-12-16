/** Formats a distance in metres for store map rows and cards. Pure, no Leaflet dependency. */
export function distanceLabel(metres: number): string {
  if (!Number.isFinite(metres) || metres < 0) return "";
  return metres < 1000 ? `${Math.max(10, Math.round(metres / 10) * 10)} m` : `${(metres / 1000).toFixed(1)} km`;
}
