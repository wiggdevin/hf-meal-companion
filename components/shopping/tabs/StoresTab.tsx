"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { ChevronRight, MapPin, Search, Utensils } from "lucide-react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import StoreCard from "@/components/shopping/StoreCard";
import StoreCompareSheet from "@/components/shopping/StoreCompareSheet";
import StoresRail, { savedToPlace } from "@/components/shopping/StoresRail";
import { DEFAULT_PLACES, savedArea } from "@/components/shopping/build/StepStores";
import { lazySheet, useIdlePreload } from "@/components/ui/lazy-sheet";
import { currentAccountOrNull } from "@/lib/device/account";
import { compareStores } from "@/lib/shopping/compare-stores";
import type { PlaceStore } from "@/lib/shopping/contracts";
import { formatMoney } from "@/lib/shopping/labels";
import type { PriceBookState } from "@/lib/shopping/price-book-client";
import { normalizePriceMode, type PriceMode } from "@/lib/shopping/pricing";
import { MAX_SAVED_STORES, type SavedStore } from "@/lib/shopping/saved-stores";
import { removeStore, saveStore, StoreRequestFailed } from "@/lib/shopping/stores-client";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";

const StoreMap = dynamic(() => import("@/components/shopping/StoreMap"), {
  ssr: false,
  loading: () => <p role="status" className="m-0 text-caption text-muted">Loading the map…</p>,
});

const NearbyLunchSheet = lazySheet(() => import("@/components/shopping/NearbyLunchSheet"), "Lunch nearby");
const STORES_SHEETS = [NearbyLunchSheet];

export type StoresTabProps = {
  period: ShoppingPeriod | null;
  lines: readonly ShoppingLine[];
  openLines: readonly ShoppingLine[];
  windows: readonly ShoppingPurchaseWindow[];
  stores: readonly SavedStore[];
  prices: PriceBookState;
  today: string;
  readComplete: boolean;
  weekChecked?: (line: ShoppingLine) => boolean | null;
  onRetryPrices?: () => void;
  onChooseStore?: (placeId: string) => Promise<void>;
  onChangePriceMode?: (mode: PriceMode) => Promise<void>;
};

/**
 * Stores tab (Blueprint §3.2, §3.5): strictly <= 2 primary cards:
 *   Card 1 (`data-primary-card="stores-map"`): StoreMap (280px, Leaflet dynamic, OSM attribution)
 *     + floating StoreCard on marker tap + Shipt-style "Stores near you" rail + saved stores ♥ list.
 *   Card 2 (`data-primary-card="stores-compare"`): Inline StoreCompareSheet content for this list
 *     + "Lunch nearby" row opening lazy NearbyLunchSheet.
 */
export default function StoresTab({
  period, lines, openLines, windows, stores, prices, today, readComplete, weekChecked,
  onRetryPrices, onChooseStore, onChangePriceMode,
}: StoresTabProps) {
  const account = currentAccountOrNull();
  const [area, setArea] = useState(() => (account ? savedArea(account.userId) : ""));
  const [nearby, setNearby] = useState<PlaceStore[]>([]);
  const [center, setCenter] = useState<{ lat: number; lon: number } | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selected, setSelected] = useState<PlaceStore | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lunchOpen, setLunchOpen] = useState(false);
  useIdlePreload(STORES_SHEETS);

  const savedIds = useMemo(() => new Set(stores.map((s) => s.placeId)), [stores]);
  const myStoreId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const line of openLines) {
      if (line.storePlaceId) counts.set(line.storePlaceId, (counts.get(line.storePlaceId) ?? 0) + 1);
    }
    let best: string | null = null;
    let max = 0;
    for (const [id, count] of counts) {
      if (count > max) { best = id; max = count; }
    }
    return best ?? stores[0]?.placeId ?? null;
  }, [openLines, stores]);

  const comparison = useMemo(() => {
    if (prices.status !== "ready" || stores.length === 0) return null;
    return compareStores({
      period, openLines, windows, stores, quotes: prices.quotes,
      priceMode: normalizePriceMode(period?.priceMode), asOf: today, readComplete,
    });
  }, [period, openLines, windows, stores, prices, today, readComplete]);

  const estimateFor = (placeId: string): string | null => {
    if (!comparison) return null;
    const entry = comparison.stores.find((row) => row.store.placeId === placeId);
    if (!entry) return null;
    if (entry.complete && entry.completeTotal !== null) {
      return `Est. ${formatMoney(entry.completeTotal, comparison.currency)} for this list`;
    }
    if (entry.knownSubtotal !== null) {
      return `Est. ${formatMoney(entry.knownSubtotal, comparison.currency)} (${entry.pricedLines} of ${entry.totalLines} priced)`;
    }
    return "No prices for this list yet";
  };

  const mapStores = useMemo(() => {
    const byId = new Map<string, PlaceStore>();
    for (const row of nearby) byId.set(row.id, row);
    for (const row of stores) {
      if (row.lat !== null && row.lon !== null && !byId.has(row.placeId)) byId.set(row.placeId, savedToPlace(row));
    }
    return [...byId.values()];
  }, [nearby, stores]);

  const mapCenter = center ?? (mapStores.length > 0 ? { lat: mapStores[0].lat, lon: mapStores[0].lon } : null);

  async function findNearby() {
    const trimmed = area.trim();
    if (!trimmed) { setSearchError("Type a ZIP code, postcode, or neighborhood."); return; }
    setSearching(true); setSearchError(null);
    try {
      const geo = await DEFAULT_PLACES.geocode(trimmed, "US");
      if (geo.status !== "ok") {
        setSearchError(geo.status === "not_found" ? "Could not find that place. Try a ZIP code or city." : "Store search isn't available right now.");
        return;
      }
      const res = await DEFAULT_PLACES.stores(geo.place.lat, geo.place.lon);
      if (res.status !== "ok") { setSearchError("Could not load nearby stores. Try again."); return; }
      setCenter({ lat: geo.place.lat, lon: geo.place.lon });
      setNearby(res.stores);
      if (res.stores.length === 0) setSearchError(`No grocery stores found near ${geo.place.label}.`);
    } finally { setSearching(false); }
  }

  async function toggleFavorite(store: PlaceStore) {
    const owner = currentAccountOrNull();
    if (!owner || actionBusy) return;
    setActionBusy(true); setActionError(null);
    try {
      if (savedIds.has(store.id)) await removeStore(owner, store.id);
      else await saveStore(owner, {
        placeId: store.id, name: store.name,
        ...(store.lat ? { lat: store.lat } : {}),
        ...(store.lon ? { lon: store.lon } : {}),
      });
    } catch (cause) {
      setActionError(cause instanceof StoreRequestFailed ? cause.message : "Could not update saved store.");
    } finally { setActionBusy(false); }
  }

  async function setAsMyStore(store: PlaceStore) {
    const owner = currentAccountOrNull();
    if (!owner || actionBusy) return;
    setActionBusy(true); setActionError(null);
    try {
      if (!savedIds.has(store.id)) {
        await saveStore(owner, {
          placeId: store.id, name: store.name,
          ...(store.lat ? { lat: store.lat } : {}),
          ...(store.lon ? { lon: store.lon } : {}),
        });
      }
      if (onChooseStore && openLines.length > 0) await onChooseStore(store.id);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Could not set your store.");
    } finally { setActionBusy(false); }
  }

  return (
    <div className="flex flex-col gap-4">
      <section className="shell" aria-label="Map and your stores" data-primary-card="stores-map">
        <div className="surface flex flex-col gap-3 p-4">
          <div>
            <h2 className="m-0 text-title font-semibold">Stores near you</h2>
            <p className="m-0 text-tiny text-muted">
              {stores.length > 0
                ? `${stores.length} of ${MAX_SAVED_STORES} saved · Tap a pin or store to price this list`
                : "Search your area to browse nearby grocery stores and save favorites."}
            </p>
          </div>

          <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); void findNearby(); }}>
            <div className="flex-1">
              <Field id="stores-tab-area" label="Find stores near ZIP or area" placeholder="e.g. 94110"
                value={area} onChange={(event) => { setArea(event.target.value); setSearchError(null); }} />
            </div>
            <Button type="submit" variant="secondary" disabled={searching} leading={<Search size={16} aria-hidden="true" />}>
              {searching ? "Searching…" : "Search"}
            </Button>
          </form>

          {searchError && <Notice tone="attention" title={searchError} />}
          {actionError && <Notice tone="error" title={actionError} />}

          {mapCenter && mapStores.length > 0 ? (
            <StoreMap
              tall hideRows center={mapCenter} stores={mapStores} pickedIds={[...savedIds]}
              onToggle={(store) => setSelected(store)} onMarkerSelect={(store) => setSelected(store)}
              overlay={selected ? (
                <StoreCard
                  store={selected} isSaved={savedIds.has(selected.id)} isMyStore={selected.id === myStoreId}
                  estimatedLabel={estimateFor(selected.id)} busy={actionBusy}
                  onToggleFavorite={(s) => void toggleFavorite(s)} onSetAsMyStore={(s) => void setAsMyStore(s)}
                  onClose={() => setSelected(null)}
                />
              ) : null}
            />
          ) : (
            <div className="flex items-center gap-2 rounded-2xl border border-hairline px-3 py-3 text-caption text-muted">
              <MapPin size={18} aria-hidden="true" className="shrink-0" />
              <span>Search an area above to open the store map.</span>
            </div>
          )}

          <StoresRail
            nearby={nearby} stores={stores} savedIds={savedIds} myStoreId={myStoreId}
            actionBusy={actionBusy} estimateFor={estimateFor} onSelect={setSelected}
            onToggleFavorite={(s) => void toggleFavorite(s)}
          />
        </div>
      </section>

      <section className="shell" aria-label="Compare for this list" data-primary-card="stores-compare">
        <div className="surface flex flex-col gap-3 p-4">
          <h2 className="m-0 text-title font-semibold">Compare for this list</h2>
          <StoreCompareSheet
            inline openLines={openLines} valueLines={lines} weekChecked={weekChecked} windows={windows}
            period={period} stores={stores} prices={prices} today={today} readComplete={readComplete}
            onRetryPrices={onRetryPrices} onChooseStore={onChooseStore} onChangePriceMode={onChangePriceMode}
            onClose={() => {}}
          />
          <button
            type="button" aria-haspopup="dialog" onClick={() => setLunchOpen(true)}
            className="tap flex min-h-11 items-center justify-between gap-3 rounded-2xl border border-hairline px-3 py-2 text-left"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Utensils size={18} aria-hidden="true" className="shrink-0 text-charcoal" />
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-caption font-semibold text-charcoal">Lunch nearby</span>
                <span className="truncate text-tiny text-muted">Saved home &amp; travel areas</span>
              </span>
            </span>
            <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-muted" />
          </button>
        </div>
      </section>

      {lunchOpen && <NearbyLunchSheet onClose={() => setLunchOpen(false)} />}
    </div>
  );
}
