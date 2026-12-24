"use client";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { Heart } from "lucide-react";
import { ChipGroup } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import { AccountChanged, currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { MAX_STORES } from "@/lib/shopping/build-flow";
import type { GeocodeResult, PlaceStore } from "@/lib/shopping/contracts";
import { geocodePlace, nearbyStores, PLACES_UNAVAILABLE_COPY, roundCoord,
  type GeocodeAnswer, type StoresAnswer } from "@/lib/shopping/places-client";
import { readUnlessWritten } from "@/lib/shopping/read-unless-written";
import { MAX_SAVED_STORES, type SavedStore } from "@/lib/shopping/saved-stores";
import { loadStores as loadSavedStores, onStoresChange, removeStore, saveStore, StoreRequestFailed } from "@/lib/shopping/stores-client";

const StoreMap = dynamic(() => import("@/components/shopping/StoreMap"), {
  ssr: false, loading: () => <p role="status" className="m-0 text-caption text-muted">Loading the map…</p>,
});
const COUNTRIES = ["US", "CA", "GB", "IE", "AU", "NZ"] as const; const MAX_AREA = 120;
const areaKey = (id: string) => `shopping-build-area:${id}`;
export function savedArea(id: string): string {
  try { return window.localStorage.getItem(areaKey(id)) ?? window.localStorage.getItem(`shopping-location:${id}`) ?? ""; }
  catch { return ""; }
}
const saveArea = (id: string, area: string) => {
  try { window.localStorage.setItem(areaKey(id), area.trim().slice(0, MAX_AREA)); } catch { /* blocked */ }
};
export type PlacesPort = {
  geocode: (q: string, c: string) => Promise<GeocodeAnswer>; stores: (lat: number, lon: number) => Promise<StoresAnswer>;
  locate: () => Promise<{ lat: number; lon: number } | null>;
};
const browserLocate = () => new Promise<{ lat: number; lon: number } | null>((resolve) => {
  if (typeof navigator === "undefined" || !navigator.geolocation) { resolve(null); return; }
  navigator.geolocation.getCurrentPosition(
    (p) => resolve({ lat: roundCoord(p.coords.latitude), lon: roundCoord(p.coords.longitude) }),
    () => resolve(null), { enableHighAccuracy: false, maximumAge: 600_000, timeout: 10_000 });
});
export const DEFAULT_PLACES: PlacesPort = { geocode: geocodePlace, stores: nearbyStores, locate: browserLocate };
const asPlace = (s: SavedStore): PlaceStore => ({ id: s.placeId, name: s.name, lat: s.lat ?? 0, lon: s.lon ?? 0, distanceM: 0 });
type Phase = { kind: "area" } | { kind: "busy"; text: string } | { kind: "confirm"; place: GeocodeResult }
  | { kind: "map"; place: GeocodeResult; stores: PlaceStore[] } | { kind: "unavailable" };

/** Build step 4: area search or coarse location, confirmation, and nearby store map/picks. */
export default function StepStores({ accountId, countryCode, picked, onToggle, onNext, onSkip, places = DEFAULT_PLACES }: {
  accountId: string; countryCode: string | null; picked: PlaceStore[]; onToggle: (store: PlaceStore) => void;
  onNext: () => void; onSkip: () => void; places?: PlacesPort;
}) {
  const [area, setArea] = useState(() => savedArea(accountId)); const [country, setCountry] = useState<string | null>(countryCode);
  const [phase, setPhase] = useState<Phase>({ kind: "area" }); const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<readonly SavedStore[]>([]); const [note, setNote] = useState<string | null>(null);
  const handle = (): AccountHandle | null => { const b = currentAccountOrNull(); return b?.userId === accountId ? b : null; };
  const pickedNow = useRef(picked); const mounted = useRef(true);
  const saving = useRef(new Set<string>()); const seq = useRef(0);
  useEffect(() => { pickedNow.current = picked; });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; seq.current += 1; }; }, []);
  useEffect(() => {
    const owner = handle(); if (!owner) return;
    let live = true; let writes = 0;
    void readUnlessWritten(() => loadSavedStores(owner), () => writes).then((r) => live && r && setSaved(r), () => undefined);
    const off = onStoresChange((chg, epoch) => {
      if (!live || epoch !== owner.epoch) return; writes += 1;
      setSaved((rows) => chg.kind === "replace" ? chg.stores : chg.kind === "remove" ? rows.filter((r) => r.placeId !== chg.placeId)
        : [...rows.filter((r) => r.placeId !== chg.store.placeId), chg.store].sort((a, b) => a.name.localeCompare(b.name)));
    });
    return () => { live = false; off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId]);
  async function runPhase<T>(text: string, work: () => Promise<T>, apply: (val: T) => void) {
    setError(null); setPhase({ kind: "busy", text }); const mine = ++seq.current;
    const res = await work(); if (mine === seq.current) apply(res);
  }
  const find = () => {
    if (!area.trim()) { setError("Type a ZIP code, postcode or neighborhood."); return; }
    if (!country) { setError("Pick your country first."); return; }
    void runPhase("Finding that place…", () => places.geocode(area, country), (a) => {
      if (a.status === "ok") { saveArea(accountId, area); setPhase({ kind: "confirm", place: a.place }); }
      else if (a.status === "unavailable") setPhase({ kind: "unavailable" });
      else { setPhase({ kind: "area" }); setError(a.status === "not_found"
        ? "We couldn't find that place. Try a ZIP code or a nearby city." : "That didn't work. Try again."); }
    });
  };
  const locate = () => void runPhase("Finding where you are…", () => places.locate(), (spot) => {
    if (!spot) { setPhase({ kind: "area" }); setError("Your location isn't available. Type an area instead."); return; }
    setPhase({ kind: "confirm", place: { ...spot, label: "your location" } });
  });
  const loadStores = (place: GeocodeResult) => void runPhase("Finding stores nearby…", () => places.stores(place.lat, place.lon), (a) => {
    if (a.status === "ok") {
      setPhase({ kind: "map", place, stores: a.stores });
      if (!picked.length) for (const s of a.stores.filter((r) => saved.some((o) => o.placeId === r.id)).slice(0, MAX_STORES)) onToggle(s);
    } else if (a.status === "unavailable") setPhase({ kind: "unavailable" });
    else { setPhase({ kind: "confirm", place }); setError("Stores didn't load. Try again."); }
  });
  const onStoreErr = (fallback: string) => (c: unknown) => {
    if (mounted.current && !(c instanceof AccountChanged)) setNote(c instanceof StoreRequestFailed ? c.message : fallback);
  };
  const toggle = (s: PlaceStore) => {
    const owner = handle();
    if (picked.some((r) => r.id === s.id) || !owner || saved.some((r) => r.placeId === s.id)) { onToggle(s); return; }
    if (picked.length >= MAX_STORES || saving.current.has(s.id)) return;
    setNote(null); saving.current.add(s.id);
    void saveStore(owner, { placeId: s.id, name: s.name, lat: s.lat, lon: s.lon }).then(() => {
      if (mounted.current && !pickedNow.current.some((r) => r.id === s.id) && pickedNow.current.length < MAX_STORES) onToggle(s);
    }, onStoreErr(`${s.name} didn't save. Try again.`)).finally(() => { saving.current.delete(s.id); });
  };
  const drop = (s: SavedStore) => {
    const owner = handle(); if (!owner) return; setNote(null);
    if (picked.some((r) => r.id === s.placeId)) onToggle(asPlace(s));
    void removeStore(owner, s.placeId).catch(onStoreErr(`${s.name} wasn't removed. Try again.`));
  };
  const countries = countryCode && !(COUNTRIES as readonly string[]).includes(countryCode) ? [countryCode, ...COUNTRIES] : [...COUNTRIES];
  return <div className="flex flex-col gap-3">
    <h3 className="m-0 text-body font-semibold text-charcoal">Stores near you</h3>
    {saved.length > 0 && <section aria-label="Your stores" className="flex flex-col gap-2">
      <p className="m-0 text-caption text-muted">Your stores ({saved.length} of {MAX_SAVED_STORES})</p>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">{saved.map((s) => (
        <li key={s.placeId} className="flex items-center justify-between gap-2">
          <Chip selected={picked.some((r) => r.id === s.placeId)} onClick={() => onToggle(asPlace(s))}>
            <Heart size={14} aria-hidden="true" fill="currentColor" className="mr-1 inline-block align-middle" />{s.name}</Chip>
          <Button variant="tertiary" aria-label={`Remove ${s.name}`} onClick={() => drop(s)}>Remove</Button></li>
      ))}</ul></section>}
    {note && <p role="alert" className="m-0 text-caption text-alert">{note}</p>}
    {phase.kind === "area" && <>
      <Field id="build-area" label="ZIP code or area" autoComplete="postal-code" value={area} error={error}
        maxLength={MAX_AREA} onChange={(e) => { setArea(e.target.value); setError(null); }} />
      <ChipGroup label="Country" options={countries.map((c) => ({ value: c, label: c }))}
        selected={(c) => country === c} onPick={(c) => { setCountry(c); setError(null); }} />
      <div className="flex flex-wrap gap-2"><Button variant="primary" onClick={find}>Find stores</Button>
        <Button variant="secondary" onClick={locate}>Use my location</Button></div></>}
    {phase.kind === "busy" && <p role="status" className="m-0 text-caption text-muted">{phase.text}</p>}
    {phase.kind === "confirm" && <>
      <p className="m-0 text-body text-charcoal">Near {phase.place.label}. Is this right?</p>
      {error && <p role="alert" className="m-0 text-caption text-alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="tertiary" onClick={() => { seq.current += 1; setPhase({ kind: "area" }); setError(null); }}>Change</Button>
        <Button variant="primary" onClick={() => { setError(null); loadStores(phase.place); }}>Yes, show stores</Button></div></>}
    {phase.kind === "map" && (!phase.stores.length ? <p className="m-0 text-body text-muted">No stores found near {phase.place.label}.</p>
      : <StoreMap center={{ lat: phase.place.lat, lon: phase.place.lon }} stores={phase.stores}
        pickedIds={picked.map((s) => s.id)} onToggle={toggle} />)}
    {phase.kind === "unavailable" && <p className="m-0 text-body text-muted">{PLACES_UNAVAILABLE_COPY}</p>}
    <div className="flex flex-wrap gap-2"><Button variant="tertiary" onClick={onSkip}>Skip</Button>
      {picked.length > 0 && <Button variant="primary" onClick={onNext}>Next: save</Button>}</div>
  </div>;
}
