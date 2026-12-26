import { describe, expect, it } from "vitest";
import type { PlaceStore } from "@/lib/shopping/contracts";
import { distanceLabel, metresBetween } from "@/lib/shopping/distance";
import { mainReason, needsMembership, pickTrip, SECOND_STOP_M, storeReason } from "@/lib/shopping/week/trip";

/** One degree of latitude is about 111,195 m, so `km` puts a store that far north of the person. */
const at = (id: string, name: string, km: number, full: boolean | undefined = true): PlaceStore =>
  ({ id, name, lat: 40 + km / 111.195, lon: -74, distanceM: Math.round(km * 1000), full });
const none = new Set<string>();
const DELI = at("deli", "Corner Deli", 0.1, false), CLUB = at("club", "Costco Wholesale", 0.5);
const NEAR = at("near", "Alder Market", 1), NEXT = at("next", "Birch Foods", 2), FAR = at("far", "Cedar Grocer", 6);
const ALL = [FAR, CLUB, NEXT, DELI, NEAR];

describe("pickTrip", () => {
  it("picks the nearest full store, with the others nearest first", () => {
    const trip = pickTrip(ALL, none)!;
    expect([trip.main.id, trip.others.map((s) => s.id)]).toEqual(["near", ["deli", "club", "next", "far"]]);
    expect(pickTrip([FAR, DELI], none)!.main.id).toBe("far");
    expect(pickTrip([at("b", "Butcher", 0.3, false), DELI], none)!.main.id).toBe("deli");
    expect(pickTrip([], none)).toBeNull();
  });
  it("puts the person's own store first, and the one they just picked before that", () => {
    const saved = new Set(["far", "next"]);
    expect([pickTrip(ALL, saved)!.main.id, pickTrip(ALL, saved, "deli")!.main.id, pickTrip(ALL, saved, "gone")!.main.id])
      .toEqual(["next", "deli", "next"]);
  });
  it("does not pick a members-only store by itself", () => {
    for (const name of ["Costco Wholesale", "Sam's Club", "Sam’s Club", "BJ's Wholesale Club"]) {
      const club = at("club", name, 0.2);
      expect([needsMembership(club), pickTrip([club, FAR], none)!.main.id, pickTrip([club, NEAR], none)!.second], name).toEqual([true, "far", null]);
      expect([pickTrip([club, FAR], new Set(["club"]))!.main.id, pickTrip([club, FAR], none, "club")!.main.id], name).toEqual(["club", "club"]);
    }
    const only = pickTrip([CLUB], none)!;
    expect([only.main.id, mainReason(only, none), needsMembership({ name: "Samantha's Market" })]).toEqual(["club", "Members only", false]);
  });
  it("names a second store only when it is close to the first, another brand, and not a small shop", () => {
    expect(pickTrip(ALL, none)!.second?.id).toBe("next");
    expect(pickTrip(ALL, none, "far")!.second).toBeNull();
    expect(pickTrip([NEAR, at("twin", " alder market", 1.2), at("butcher", "Butcher", 1.1, false)], none)!.second).toBeNull();
    const second = pickTrip([NEAR, at("a", "Dogwood", 2.4), at("b", "Elm", 0.4), at("c", "Fir", 1 + (SECOND_STOP_M + 50) / 1000)], none, "near")!.second;
    expect(second?.id).toBe("b");
  });
});

describe("the reason beside a store", () => {
  it("says only what the app knows, with no word on price or quality", () => {
    const trips = [undefined, ...ALL.map((s) => s.id)].flatMap((wanted) => [none, new Set(["far"])].map((saved) => {
      const trip = pickTrip(ALL, saved, wanted)!;
      return [mainReason(trip, saved), ...trip.others.map((s) => storeReason(s, saved))];
    })).flat();
    expect(new Set(trips)).toEqual(new Set(["Full grocery store", "One of your stores", "Members only", "Smaller shop"]));
    for (const text of trips) expect(text).not.toMatch(/cheap|price|cost|sav(?:e|ing)|deal|best|quality|top|better|value/i);
  });
  it("says closest only when no other full store is nearer, a members-only one included", () => {
    const open = ALL.filter((s) => s !== CLUB);
    const reason = (saved: ReadonlySet<string>, wanted?: string, stores = open) => mainReason(pickTrip(stores, saved, wanted)!, saved);
    expect([reason(none), reason(none, "far"), reason(new Set(["far"])), reason(none, "deli"), reason(none, undefined, ALL)])
      .toEqual(["Closest full grocery store", "Full grocery store", "One of your stores", "Smaller shop", "Full grocery store"]);
  });
});

describe("distances", () => {
  it("measures metres between two places", () => {
    expect(metresBetween(NEAR, NEAR)).toBe(0);
    expect(Math.abs(metresBetween(NEAR, FAR) - 5000)).toBeLessThan(5);
    expect(metresBetween(FAR, NEAR)).toBeCloseTo(metresBetween(NEAR, FAR), 6);
  });
  it("says miles in the US and the UK, metres and kilometres elsewhere", () => {
    expect([distanceLabel(1609.344, "US"), distanceLabel(4000, "GB"), distanceLabel(20, "US")]).toEqual(["1.0 mi", "2.5 mi", "0.1 mi"]);
    expect([distanceLabel(4, "CA"), distanceLabel(744, "AU"), distanceLabel(4040, null), distanceLabel(4040)]).toEqual(["10 m", "740 m", "4.0 km", "4.0 km"]);
    expect([distanceLabel(-1, "US"), distanceLabel(Number.NaN)]).toEqual(["", ""]);
  });
});
