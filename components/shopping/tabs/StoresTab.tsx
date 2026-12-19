"use client";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { MapPin, Search, Utensils } from "lucide-react";
import StoreCard from "@/components/shopping/StoreCard";
import StoreCompareSheet from "@/components/shopping/StoreCompareSheet";
import { DEFAULT_PLACES, savedArea } from "@/components/shopping/build/StepStores";
import { errMsg, HeartBtn, ShopCard, TabActionRow, useBusyError } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import { lazySheet, useIdlePreload } from "@/components/ui/lazy-sheet";
import { currentAccountOrNull } from "@/lib/device/account";
import { compareStores } from "@/lib/shopping/compare-stores";
import type { PlaceStore } from "@/lib/shopping/contracts";
import { distanceLabel } from "@/lib/shopping/distance";
import { formatMoney } from "@/lib/shopping/labels";
import type { PriceBookState } from "@/lib/shopping/price-book-client";
import { normalizePriceMode, type PriceMode } from "@/lib/shopping/pricing";
import { MAX_SAVED_STORES, type SavedStore } from "@/lib/shopping/saved-stores";
import { removeStore, saveStore, StoreRequestFailed } from "@/lib/shopping/stores-client";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";

const StoreMap = dynamic(() => import("@/components/shopping/StoreMap"), {
  ssr: false, loading: () => <p role="status" className="m-0 text-caption text-muted">Loading the map…</p>,
});
const NearbyLunchSheet = lazySheet(() => import("@/components/shopping/NearbyLunchSheet"), "Lunch nearby");
const initials = (n: string) => {
  const p = n.trim().split(/\s+/).filter(Boolean);
  return !p.length ? "S" : (p.length === 1 ? p[0].slice(0, 2) : `${p[0][0]}${p[1][0]}`).toUpperCase();
};
const toPlace = (s: SavedStore): PlaceStore => ({ id: s.placeId, name: s.name, lat: s.lat ?? 0, lon: s.lon ?? 0, distanceM: 0 });
const toDraft = (s: PlaceStore) => ({ placeId: s.id, name: s.name, ...(s.lat ? { lat: s.lat } : {}), ...(s.lon ? { lon: s.lon } : {}) });

export type StoresTabProps = {
  period: ShoppingPeriod | null; lines: readonly ShoppingLine[]; openLines: readonly ShoppingLine[];
  windows: readonly ShoppingPurchaseWindow[]; stores: readonly SavedStore[]; prices: PriceBookState;
  today: string; readComplete: boolean; weekChecked?: (line: ShoppingLine) => boolean | null;
  onRetryPrices?: () => void; onChooseStore?: (placeId: string) => Promise<void>;
  onChangePriceMode?: (mode: PriceMode) => Promise<void>;
};

/** Stores tab: map + nearby rail + saved stores, and inline store comparison + lunch nearby row. */
export default function StoresTab({
  period, lines, openLines, windows, stores, prices, today, readComplete, weekChecked,
  onRetryPrices, onChooseStore, onChangePriceMode,
}: StoresTabProps) {
  const account = currentAccountOrNull();
  const [area, setArea] = useState(() => (account ? savedArea(account.userId) : ""));
  const [nearby, setNearby] = useState<PlaceStore[]>([]);
  const [center, setCenter] = useState<{ lat: number; lon: number } | null>(null);
  const [searching, setSearching] = useState(false); const [searchErr, setSearchErr] = useState<string | null>(null);
  const [selected, setSelected] = useState<PlaceStore | null>(null); const [lunchOpen, setLunchOpen] = useState(false);
  const { busy, error: actionErr, run } = useBusyError();
  useIdlePreload([NearbyLunchSheet]);

  const savedIds = useMemo(() => new Set(stores.map((s) => s.placeId)), [stores]);
  const myStoreId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of openLines) if (l.storePlaceId) counts.set(l.storePlaceId, (counts.get(l.storePlaceId) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? stores[0]?.placeId ?? null;
  }, [openLines, stores]);
  const cmp = useMemo(() => prices.status !== "ready" || !stores.length ? null
    : compareStores({ period, openLines, windows, stores, quotes: prices.quotes,
      priceMode: normalizePriceMode(period?.priceMode), asOf: today, readComplete }),
  [period, openLines, windows, stores, prices, today, readComplete]);
  const estFor = (id: string) => {
    const e = cmp?.stores.find((r) => r.store.placeId === id); if (!e || !cmp) return null;
    return e.complete && e.completeTotal !== null ? `Est. ${formatMoney(e.completeTotal, cmp.currency)} for this list`
      : e.knownSubtotal !== null ? `Est. ${formatMoney(e.knownSubtotal, cmp.currency)} (${e.pricedLines} of ${e.totalLines} priced)`
        : "No prices for this list yet";
  };
  const mapStores = useMemo(() => {
    const byId = new Map<string, PlaceStore>(nearby.map((r) => [r.id, r]));
    for (const r of stores) if (r.lat !== null && r.lon !== null && !byId.has(r.placeId)) byId.set(r.placeId, toPlace(r));
    return [...byId.values()];
  }, [nearby, stores]);
  const mapCenter = center ?? (mapStores.length ? { lat: mapStores[0].lat, lon: mapStores[0].lon } : null);

  async function findNearby() {
    const q = area.trim(); if (!q) { setSearchErr("Type a ZIP code, postcode, or neighborhood."); return; }
    setSearching(true); setSearchErr(null);
    try {
      const geo = await DEFAULT_PLACES.geocode(q, "US");
      if (geo.status !== "ok") { setSearchErr(geo.status === "not_found"
        ? "Could not find that place. Try a ZIP code or city." : "Store search isn't available right now."); return; }
      const res = await DEFAULT_PLACES.stores(geo.place.lat, geo.place.lon);
      if (res.status !== "ok") { setSearchErr("Could not load nearby stores. Try again."); return; }
      setCenter({ lat: geo.place.lat, lon: geo.place.lon }); setNearby(res.stores);
      if (!res.stores.length) setSearchErr(`No grocery stores found near ${geo.place.label}.`);
    } finally { setSearching(false); }
  }
  const act = (fn: (owner: NonNullable<ReturnType<typeof currentAccountOrNull>>) => Promise<void>, fb: string) => {
    const owner = currentAccountOrNull(); if (owner && !busy) void run(() => fn(owner), fb);
  };
  const toggleFav = (s: PlaceStore) => act(async (o) => {
    try { if (savedIds.has(s.id)) await removeStore(o, s.id); else await saveStore(o, toDraft(s)); }
    catch (c) { throw new Error(c instanceof StoreRequestFailed ? c.message : "Could not update saved store."); }
  }, "Could not update saved store.");
  const setMine = (s: PlaceStore) => act(async (o) => {
    try { if (!savedIds.has(s.id)) await saveStore(o, toDraft(s)); if (onChooseStore && openLines.length) await onChooseStore(s.id); }
    catch (c) { throw new Error(errMsg(c, "Could not set your store.")); }
  }, "Could not set your store.");

  return <div className="flex flex-col gap-4">
    <ShopCard label="Map and your stores" card="stores-map">
      <div><h2 className="m-0 text-title font-semibold">Stores near you</h2>
        <p className="m-0 text-tiny text-muted">{stores.length > 0
          ? `${stores.length} of ${MAX_SAVED_STORES} saved · Tap a pin or store to price this list`
          : "Search your area to browse nearby grocery stores and save favorites."}</p></div>
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void findNearby(); }}>
        <div className="flex-1"><Field id="stores-tab-area" label="Find stores near ZIP or area" placeholder="e.g. 94110"
          value={area} onChange={(e) => { setArea(e.target.value); setSearchErr(null); }} /></div>
        <Button type="submit" variant="secondary" disabled={searching} leading={<Search size={16} aria-hidden="true" />}>
          {searching ? "Searching…" : "Search"}</Button></form>
      {searchErr && <Notice tone="attention" title={searchErr} />}{actionErr && <Notice tone="error" title={actionErr} />}
      {mapCenter && mapStores.length > 0 ? <StoreMap tall hideRows center={mapCenter} stores={mapStores}
        pickedIds={[...savedIds]} onToggle={setSelected} onMarkerSelect={setSelected}
        overlay={selected ? <StoreCard store={selected} isSaved={savedIds.has(selected.id)} isMyStore={selected.id === myStoreId}
          estimatedLabel={estFor(selected.id)} busy={busy} onToggleFavorite={toggleFav} onSetAsMyStore={setMine}
          onClose={() => setSelected(null)} /> : null} />
        : <div className="flex items-center gap-2 rounded-2xl border border-hairline px-3 py-3 text-caption text-muted">
          <MapPin size={18} aria-hidden="true" className="shrink-0" /><span>Search an area above to open the store map.</span></div>}
      {nearby.length > 0 && <div className="flex flex-col gap-1.5">
        <h3 className="m-0 text-overline uppercase text-muted">Nearby</h3>
        <div className="shop-store-rail" role="list" aria-label="Stores near you">{nearby.map((s) => {
          const isSaved = savedIds.has(s.id);
          return <div key={s.id} role="listitem" className="shop-store-tile">
            <div className="flex items-start justify-between gap-2">
              <span className="shop-store-badge" aria-hidden="true">{initials(s.name)}</span>
              <HeartBtn saved={isSaved} busy={busy} size={16} className="-mr-2 -mt-2"
                label={isSaved ? `Unsave ${s.name}` : `Save ${s.name}`} onClick={() => toggleFav(s)} /></div>
            <button type="button" onClick={() => setSelected(s)}
              className="tap flex min-h-11 flex-col items-start justify-center rounded-xl text-left">
              <span className="w-full truncate text-caption font-semibold text-charcoal">{s.name}</span>
              <span className="text-tiny text-muted">{distanceLabel(s.distanceM)}</span></button></div>;
        })}</div></div>}
      {stores.length > 0 && <div className="flex flex-col gap-1.5">
        <h3 className="m-0 text-overline uppercase text-muted">Your saved stores</h3>
        <ul className="shop-divided-list m-0 flex list-none flex-col gap-2 p-0" aria-label="Saved stores">{stores.map((s) => {
          const place = toPlace(s); const est = estFor(s.placeId);
          return <li key={s.placeId} className="flex min-h-12 items-center justify-between gap-2">
            <button type="button" onClick={() => setSelected(place)}
              className="tap flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-xl text-left">
              <span className="shop-store-badge" aria-hidden="true">{initials(s.name)}</span>
              <span className="flex min-w-0 flex-col">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-caption font-semibold text-charcoal">{s.name}</span>
                  {s.placeId === myStoreId && <Tag tone="olive">My store</Tag>}</span>
                {est && <span className="truncate text-tiny text-muted">{est}</span>}</span></button>
            <HeartBtn saved busy={busy} label={`Remove ${s.name} from saved stores`} onClick={() => toggleFav(place)} /></li>;
        })}</ul></div>}
    </ShopCard>
    <ShopCard label="Compare for this list" card="stores-compare">
      <h2 className="m-0 text-title font-semibold">Compare for this list</h2>
      <StoreCompareSheet inline openLines={openLines} valueLines={lines} weekChecked={weekChecked} windows={windows}
        period={period} stores={stores} prices={prices} today={today} readComplete={readComplete}
        onRetryPrices={onRetryPrices} onChooseStore={onChooseStore} onChangePriceMode={onChangePriceMode} onClose={() => {}} />
      <TabActionRow icon={<Utensils size={18} aria-hidden="true" className="shrink-0 text-charcoal" />}
        title="Lunch nearby" subtitle="Saved home & travel areas" onClick={() => setLunchOpen(true)} />
    </ShopCard>
    {lunchOpen && <NearbyLunchSheet onClose={() => setLunchOpen(false)} />}
  </div>;
}
