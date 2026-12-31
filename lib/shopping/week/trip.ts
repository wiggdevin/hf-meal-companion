/** Picks one store for the whole list, and one more close to it for what the first does not have. Pure. */
import type { PlaceStore } from "@/lib/shopping/contracts";
import { metresBetween } from "@/lib/shopping/distance";

export type Trip = { main: PlaceStore; second: PlaceStore | null; others: PlaceStore[] };
/** A second stop is only worth naming when it is a short drive or walk from the first. */
export const SECOND_STOP_M = 1_600;
const MEMBERS = /^(?:costco|sam['’]?s club|bj['’]?s wholesale)/i;
export const needsMembership = (store: Pick<PlaceStore, "name">) => MEMBERS.test(store.name.trim());
const brand = (store: PlaceStore) => store.name.trim().toLowerCase();

export function pickTrip(stores: readonly PlaceStore[], savedIds: ReadonlySet<string>, wantedId?: string | null): Trip | null {
  const near = [...stores].sort((a, b) => a.distanceM - b.distanceM);
  const open = near.filter((s) => !needsMembership(s));
  const main = near.find((s) => s.id === wantedId) ?? near.find((s) => savedIds.has(s.id))
    ?? open.find((s) => s.full) ?? open[0] ?? near[0];
  if (!main) return null;
  const second = open.filter((s) => s.id !== main.id && s.full !== false && brand(s) !== brand(main))
    .map((s) => ({ s, away: metresBetween(main, s) })).filter(({ away }) => away <= SECOND_STOP_M)
    .sort((a, b) => a.away - b.away)[0]?.s ?? null;
  return { main, second, others: near.filter((s) => s.id !== main.id) };
}
/** Why this store: only what the app knows from the map. What it costs is another matter (`store-prices.ts`), so this never says cheapest or best. */
export const storeReason = (store: PlaceStore, savedIds: ReadonlySet<string>): string =>
  savedIds.has(store.id) ? "One of your stores" : needsMembership(store) ? "Members only" : store.full ? "Full grocery store" : "Smaller shop";
/** The same for the picked store. It is the closest full one only when no other full one is nearer, a members-only one included. */
export const mainReason = ({ main, others }: Trip, savedIds: ReadonlySet<string>): string =>
  !savedIds.has(main.id) && main.full && !needsMembership(main) && !others.some((s) => s.full && s.distanceM < main.distanceM)
    ? "Closest full grocery store" : storeReason(main, savedIds);
