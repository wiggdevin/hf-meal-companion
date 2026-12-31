"use client";
import { useState } from "react";
import { Check, ChevronRight, Navigation, Truck } from "lucide-react";
import AverageCost from "@/components/shopping/flow/AverageCost";
import KrogerCart from "@/components/shopping/flow/KrogerCart";
import type { AverageCostState } from "@/components/shopping/flow/useAverageCost";
import type { KrogerCartState } from "@/components/shopping/flow/useKrogerCart";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import type { StorePrice } from "@/lib/shopping/receipt/compare";
import { deliveryServices, directionsUrl } from "@/lib/shopping/week/delivery";

export type StepReadyProps = {
  count: number; country: string | null; store: { name: string; lat: number | null; lon: number | null } | null;
  /** Whether the list was checked against the food rules of this moment. Nothing goes to a service before it was. */
  check: "checking" | "done" | "failed"; onCheck: () => void;
  /** The foods the rules allow, as plain text, for the service that brings them. */
  text: string;
  /** The foods the rules block, or that could not be checked: they stay on the list, and are never copied. */
  held: readonly string[]; onChangeStore: () => void;
  /** The list as a cart at a Kroger store. Without one, the services that bring groceries stand open. */
  cart?: KrogerCartState;
  /** About what the list costs, where the store's own prices are not known. */
  cost?: AverageCostState;
  /** What receipts say about the picked store. */ here?: StorePrice | null;
};
const copy = async (text: string) => {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
};

/** Step 3: the list is saved. Go there, or have it brought. Nothing is ordered here, and the copy never says so. */
export default function StepReady({ count, country, store, check, onCheck, text, held, onChangeStore, cart, cost, here }: StepReadyProps) {
  const [copied, setCopied] = useState<{ name: string; ok: boolean } | null>(null);
  const carted = cart !== undefined && cart.phase.kind !== "none";
  // Its own site stays among the services when there is no cart to fill.
  const filled = cart?.phase.kind === "loading" || (cart?.phase.kind === "ready" && cart.phase.basket.items.length > 0);
  // With every food in the cart already, there is nothing to bring.
  const services = (check === "done" && text === "" && held.length === 0 ? [] : deliveryServices(country, store?.name ?? null)).filter((s) => !filled || s.id !== "kroger");
  const spot = store && store.lat !== null && store.lon !== null ? { lat: store.lat, lon: store.lon } : null;
  const delivery = <div className="flex flex-col gap-2">
    {check === "failed" && <Notice tone="error" title="Your list could not be checked against your food rules." action={{ label: "Try again", onClick: onCheck }}>
      It is copied only after that.</Notice>}
    {check === "checking" && <><p role="status" className="m-0 text-caption text-muted">Checking your list…</p><span aria-hidden="true" className="week-ghost" /></>}
    {check === "done" && text !== "" && <><p className="m-0 text-caption text-muted">We copy your list and open the service. You choose and pay there.</p>
      <div className="week-services" data-count={services.length}>{services.map((s) => (
        <a key={s.id} href={s.url} target="_blank" rel="noreferrer" className="tap" onClick={() => void copy(text).then((ok) => setCopied({ name: s.name, ok }))}>
          {s.name}</a>))}</div></>}
    {check === "done" && held.length > 0 && <p className="m-0 text-caption text-graphite">Not copied, because of your food rules: {held.join(", ")}.
      {held.length === 1 ? " It is" : " They are"} marked on your list.</p>}
    <p role="status" className="m-0 text-caption text-graphite">{copied && (copied.ok ? `Your list is copied. Search for it in ${copied.name}.`
      : `${copied.name} is open, but your list could not be copied.`)}</p>
  </div>;
  return <div className="flex flex-col gap-5">
    <div className="week-done">
      {!carted && <span aria-hidden="true" className="week-done-mark"><Check size={30} strokeWidth={3} /></span>}
      <p className="m-0 text-title font-semibold text-charcoal">{count} {count === 1 ? "thing" : "things"} to get{store ? ` at ${store.name}` : ""}</p>
      <button type="button" onClick={onChangeStore} className="tap min-h-11 px-3 text-caption font-semibold text-muted underline">
        {store ? "Change store" : "Find a store near me"}</button>
    </div>
    {cart && store && <KrogerCart cart={cart} store={store.name} />}
    {cost && !carted && <AverageCost cost={cost} here={here} />}
    {store && spot && <a href={directionsUrl(spot)} target="_blank" rel="noreferrer" className="week-go tap">
      <Navigation size={20} aria-hidden="true" /><span className="min-w-0 flex-1 truncate">Directions to {store.name}</span>
      <ChevronRight size={18} aria-hidden="true" /></a>}
    {services.length > 0 && (carted ? <Disclosure title="Other delivery services" count={services.length} variant="row" size="sm">{delivery}</Disclosure>
      : <section aria-label="Get it delivered" className="flex flex-col gap-2">
        <h3 className="m-0 flex items-center gap-2 text-body font-semibold text-charcoal"><Truck size={18} aria-hidden="true" />Get it delivered</h3>
        {delivery}</section>)}
  </div>;
}
