"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PlaceStore } from "@/lib/shopping/contracts";
import { roundCoord, type StoresAnswer } from "@/lib/shopping/places-client";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { PLACES, saveArea, savedArea, savedCountry, type PlacesPort } from "@/lib/shopping/week/places";

export type StorePhase =
  | { kind: "idle" } | { kind: "busy"; text: string } | { kind: "ask"; error: string | null } | { kind: "off" }
  | { kind: "map"; near: string; center: { lat: number; lon: number }; stores: PlaceStore[] };
export type StoreSearch = {
  phase: StorePhase;
  /** The area and the country as last typed or picked, also when the search found nothing. */
  area: string; country: string | null;
  /** True when a search can start without asking for anything. */
  known: boolean;
  /** Looks where the person shops or searched before. Without that it asks, or uses the phone's location after a tap that said so. */
  start: (mayLocate: boolean) => void; locate: () => void; find: (area: string, country: string) => void; ask: () => void;
};
type Spot = { lat: number; lon: number };

/** Finds the stores nearby for one open sheet. An answer that comes after a newer search is dropped. */
export function useStoreSearch(accountId: string, homeCountry: string | null, stores: readonly SavedStore[], places: PlacesPort = PLACES): StoreSearch {
  const [phase, setPhase] = useState<StorePhase>({ kind: "idle" }), [area, setArea] = useState(() => savedArea(accountId));
  const [country, setCountry] = useState(() => homeCountry ?? savedCountry(accountId));
  const spot = stores.find((s) => s.lat !== null && s.lon !== null), known = Boolean(spot || (area && country));
  const turn = useRef(0);
  useEffect(() => () => { turn.current += 1; }, []);

  const run = useCallback(async (work: (mine: () => boolean) => Promise<void>) => {
    const id = ++turn.current, mine = () => turn.current === id;
    try { await work(mine); } catch { if (mine()) setPhase({ kind: "ask", error: "That didn't work. Try again." }); }
  }, []);
  const show = useCallback(async (spot: Spot, near: string, mine: () => boolean) => {
    setPhase({ kind: "busy", text: "Finding stores near you…" });
    const answer: StoresAnswer = await places.stores(spot.lat, spot.lon);
    if (!mine()) return;
    if (answer.status === "ok" && answer.stores.length) setPhase({ kind: "map", near, center: spot, stores: answer.stores });
    else if (answer.status === "unavailable") setPhase({ kind: "off" });
    else setPhase({ kind: "ask", error: answer.status === "ok" ? `No stores found near ${near}. Try another area.` : "The stores didn't load. Try again." });
  }, [places]);
  const locate = useCallback(() => void run(async (mine) => {
    setPhase({ kind: "busy", text: "Finding where you are…" });
    const here = await places.locate();
    if (!mine()) return;
    if (here === null || here === "denied") {
      setPhase({ kind: "ask", error: here === "denied" ? "Location is off for this app. Type where you shop instead."
        : "Your location isn't available. Type where you shop instead." });
      return;
    }
    await show(here, "you", mine);
  }), [places, run, show]);
  const find = useCallback((text: string, code: string) => void run(async (mine) => {
    setArea(text); setCountry(code); setPhase({ kind: "busy", text: "Finding that place…" });
    const answer = await places.geocode(text, code);
    if (!mine()) return;
    if (answer.status === "ok") { saveArea(accountId, text, code); await show(answer.place, answer.place.label, mine); return; }
    setPhase(answer.status === "unavailable" ? { kind: "off" } : { kind: "ask", error: answer.status === "not_found"
      ? `We couldn't find that place. Try a ${code === "US" ? "ZIP code" : "postcode"} or a nearby city.` : "That didn't work. Try again." });
  }), [accountId, places, run, show]);
  const start = useCallback((mayLocate: boolean) => {
    if (spot) void run((mine) => show({ lat: roundCoord(spot.lat!), lon: roundCoord(spot.lon!) }, spot.name, mine));
    else if (area && country) find(area, country);
    else if (mayLocate) locate();
    else setPhase({ kind: "ask", error: null });
  }, [area, country, find, locate, run, show, spot]);
  const ask = useCallback(() => { turn.current += 1; setPhase({ kind: "ask", error: null }); }, []);
  return { phase, area, country, known, start, locate, find, ask };
}
