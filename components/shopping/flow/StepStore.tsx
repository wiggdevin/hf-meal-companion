"use client";
import dynamic from "next/dynamic";
import { Component, useId, useState, type ReactNode } from "react";
import { Check, MapPin, Navigation } from "lucide-react";
import { ChipGroup } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import type { StorePhase } from "@/components/shopping/flow/useStoreSearch";
import type { PlaceStore } from "@/lib/shopping/contracts";
import { distanceLabel, metresBetween } from "@/lib/shopping/distance";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { AREA_MAX, COUNTRIES } from "@/lib/shopping/week/places";
import { mainReason, storeReason, type Trip } from "@/lib/shopping/week/trip";

const StoreMap = dynamic(() => import("@/components/shopping/StoreMap"), {
  ssr: false, loading: () => <p role="status" className="week-map-wait m-0 text-caption text-muted">Loading the map…</p>,
});
/** The store list works without the map, also when its file does not load. */
class MapBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <p className="m-0 text-caption text-muted">The map didn&apos;t load. You can still pick a store.</p> : this.props.children; }
}
export type StepStoreProps = {
  phase: StorePhase; trip: Trip | null; saved: readonly SavedStore[]; country: string | null; area: string;
  /** True when the list does not exist yet, and can be made without a store. */ newFoods: boolean;
  /** Set when the settings say no country: the person picks one here. */
  askCountry: boolean; onRetry: () => void;
  onPick: (storeId: string) => void; onLocate: () => void; onFind: (area: string, country: string) => void; onAsk: () => void;
  /** Set when the account's stores are full: one has to go before this one can be kept. */
  full: boolean; onForget: (store: SavedStore) => void; /** The name of the store that was just removed. */ gone: string | null;
  /** A save is on its way: no store can go until it has ended. */ busy: boolean;
  /** The stores that the open list is split over now, in words. The picked store takes all of it. */ split: string | null;
};

function Area({ error, area, country, askCountry, onLocate, onFind }: Pick<StepStoreProps, "area" | "country" | "askCountry" | "onLocate" | "onFind"> & { error: string | null }) {
  const id = useId(), [text, setText] = useState(area), [code, setCode] = useState(country);
  const [problem, setProblem] = useState<string | null>(null);
  const label = code === "US" ? "ZIP code or city" : "Postcode or city";
  return <form className="flex flex-col gap-4" onSubmit={(e) => {
    e.preventDefault();
    if (!text.trim()) setProblem(`Type your ${label.toLowerCase().replace("zip", "ZIP")}.`);
    else if (!code) setProblem("Pick your country first.");
    else onFind(text, code);
  }}>
    <span aria-hidden="true" className="week-pin"><MapPin size={26} /></span>
    <p className="m-0 text-body text-graphite">Where do you shop? We use this only to find stores near you.</p>
    <Button variant="primary" block leading={<Navigation size={16} aria-hidden="true" />} onClick={onLocate}>Use my location</Button>
    <Field id={id} label={label} autoComplete="postal-code" enterKeyHint="search" value={text} maxLength={AREA_MAX}
      error={problem ?? error} onChange={(e) => { setText(e.target.value); setProblem(null); }} />
    {askCountry && <ChipGroup label="Country" options={COUNTRIES.map((c) => ({ value: c, label: c }))}
      selected={(c) => code === c} onPick={(c) => { setCode(c); setProblem(null); }} />}
    <Button type="submit" block>Find stores</Button>
  </form>;
}

const SavedStores = ({ saved, onForget, busy }: Pick<StepStoreProps, "saved" | "onForget" | "busy">) => <ul className="m-0 flex list-none flex-col p-0">
  {saved.map((s) => <li key={s.placeId} className="flex min-h-11 items-center justify-between gap-2">
    <span className="min-w-0 truncate text-body text-charcoal">{s.name}</span>
    <Button variant="tertiary" size="sm" aria-label={`Remove ${s.name}`} disabled={busy} onClick={() => onForget(s)}>Remove</Button></li>)}</ul>;

/** Step 2: one store for the whole list, picked already, on a map of what is nearby. */
export default function StepStore({ phase, trip, saved, country, area, newFoods, askCountry, onRetry, onPick, onLocate, onFind, onAsk, full, onForget, gone, busy, split }: StepStoreProps) {
  if (phase.kind === "idle" || phase.kind === "busy") return <div role="status" className="flex flex-col gap-3">
    <p className="m-0 text-caption text-muted">{phase.kind === "busy" ? phase.text : "Finding stores near you…"}</p>
    <span aria-hidden="true" className="week-ghost week-ghost-map" /><span aria-hidden="true" className="week-ghost" />
  </div>;
  if (phase.kind === "ask") return <Area error={phase.error} area={area} country={country} askCountry={askCountry} onLocate={onLocate} onFind={onFind} />;
  if (phase.kind === "off" || !trip) return <Notice tone="attention" title="Store search isn't available right now."
    action={{ label: "Try again", onClick: onRetry }}>
    {newFoods ? "You can make your list without a store and add one later." : "Your list is safe. Pick a store later."}</Notice>;

  const savedIds = new Set(saved.map((s) => s.placeId)), found = trip.others.length + 1, far = (s: PlaceStore) => distanceLabel(s.distanceM, country);
  return <div className="flex flex-col gap-4">
    <p role="status" className="sr-only">{found} {found === 1 ? "store" : "stores"} near {phase.near}. {trip.main.name} is picked.</p>
    <p role="status" className="sr-only">{gone && `${gone} is removed.`}</p>
    {full && <div className="flex flex-col gap-2">
      <Notice tone="attention" title="You can keep 12 stores. Remove one to add this one." />
      <SavedStores saved={saved} onForget={onForget} busy={busy} />
    </div>}
    <MapBoundary><StoreMap center={phase.center} stores={phase.stores} mainId={trip.main.id} secondId={trip.second?.id ?? null} onPick={(s) => onPick(s.id)} /></MapBoundary>
    <div className="week-store">
      <span aria-hidden="true" className="week-store-rank">1</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <strong className="truncate text-title font-semibold text-charcoal">{trip.main.name}</strong>
        <span className="text-caption text-muted">{mainReason(trip, savedIds)} · {far(trip.main)}</span>
      </span>
      <Check size={20} aria-hidden="true" className="shrink-0 text-charcoal" />
    </div>
    {split && <Notice tone="attention" title={`Your list is split between ${split}.`}>This moves all of it to {trip.main.name}.</Notice>}
    {trip.second && <p className="m-0 text-caption text-muted">
      Backup: {trip.second.name}, {distanceLabel(metresBetween(trip.main, trip.second), country)} from {trip.main.name}, for anything it doesn&apos;t have.</p>}
    {trip.others.length > 0 && <Disclosure variant="row" title="Other stores" count={trip.others.length}>
      <ul className="m-0 flex list-none flex-col p-0" aria-label="Other stores nearby">{trip.others.map((s) => <li key={s.id}>
        <button type="button" onClick={() => onPick(s.id)} className="tap flex min-h-12 w-full items-center gap-3 rounded-xl text-left">
          <span className="flex min-w-0 flex-1 flex-col"><span className="truncate text-body text-charcoal">{s.name}</span>
            <span className="text-tiny text-muted">{storeReason(s, savedIds)}</span></span>
          <span className="shrink-0 text-caption tabular-nums text-muted">{far(s)}</span></button></li>)}</ul>
    </Disclosure>}
    {!full && saved.length > 0 && <Disclosure variant="row" title="Your stores" count={saved.length}><SavedStores saved={saved} onForget={onForget} busy={busy} /></Disclosure>}
    <p className="m-0 flex flex-wrap items-center gap-x-1 text-caption text-muted">Near {phase.near}
      <button type="button" onClick={onAsk} className="tap inline-flex min-h-11 items-center px-2 font-semibold text-charcoal underline">Change</button></p>
  </div>;
}
