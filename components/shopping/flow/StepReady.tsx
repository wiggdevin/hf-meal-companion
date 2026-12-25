"use client";
import { useState } from "react";
import { Check, ChevronRight, Navigation, Truck } from "lucide-react";
import { deliveryServices, directionsUrl } from "@/lib/shopping/week/delivery";

export type StepReadyProps = {
  count: number; country: string | null; store: { name: string; lat: number | null; lon: number | null } | null;
  /** The list as plain text, for the service that brings it. */
  text: string; onChangeStore: () => void;
};
const copy = async (text: string) => {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
};

/** Step 3: the list is saved. Go there, or have it brought. Nothing is ordered here, and the copy never says so. */
export default function StepReady({ count, country, store, text, onChangeStore }: StepReadyProps) {
  const [copied, setCopied] = useState<{ name: string; ok: boolean } | null>(null);
  const services = deliveryServices(country, store?.name ?? null);
  const spot = store && store.lat !== null && store.lon !== null ? { lat: store.lat, lon: store.lon } : null;
  return <div className="flex flex-col gap-5">
    <div className="week-done">
      <span aria-hidden="true" className="week-done-mark"><Check size={30} strokeWidth={3} /></span>
      <p className="m-0 text-title font-semibold text-charcoal">{count} {count === 1 ? "thing" : "things"} to get{store ? ` at ${store.name}` : ""}</p>
      <button type="button" onClick={onChangeStore} className="tap min-h-11 px-3 text-caption font-semibold text-muted underline">
        {store ? "Change store" : "Find a store near me"}</button>
    </div>
    {store && spot && <a href={directionsUrl(spot)} target="_blank" rel="noreferrer" className="week-go tap">
      <Navigation size={20} aria-hidden="true" /><span className="min-w-0 flex-1 truncate">Directions to {store.name}</span>
      <ChevronRight size={18} aria-hidden="true" /></a>}
    {services.length > 0 && <section aria-label="Get it delivered" className="flex flex-col gap-2">
      <h3 className="m-0 flex items-center gap-2 text-body font-semibold text-charcoal"><Truck size={18} aria-hidden="true" />Get it delivered</h3>
      <p className="m-0 text-caption text-muted">We copy your list and open the service. You choose and pay there.</p>
      <div className="week-services" data-count={services.length}>{services.map((s) => (
        <a key={s.id} href={s.url} target="_blank" rel="noreferrer" className="tap" onClick={() => void copy(text).then((ok) => setCopied({ name: s.name, ok }))}>
          {s.name}</a>))}</div>
      <p role="status" className="m-0 text-caption text-graphite">{copied && (copied.ok ? `Your list is copied. Search for it in ${copied.name}.`
        : `${copied.name} is open, but your list could not be copied.`)}</p>
    </section>}
  </div>;
}
