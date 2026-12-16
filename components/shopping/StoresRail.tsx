"use client";

import { Heart } from "lucide-react";
import Tag from "@/components/ui/Tag";
import type { PlaceStore } from "@/lib/shopping/contracts";
import { distanceLabel } from "@/lib/shopping/distance";
import type { SavedStore } from "@/lib/shopping/saved-stores";

export function storeInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "S";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function savedToPlace(store: SavedStore): PlaceStore {
  return { id: store.placeId, name: store.name, lat: store.lat ?? 0, lon: store.lon ?? 0, distanceM: 0 };
}

/**
 * Shipt-style horizontal "Stores near you" logo-tile rail and saved-stores ♥ list (Blueprint §3.5).
 */
export default function StoresRail({
  nearby,
  stores,
  savedIds,
  myStoreId,
  actionBusy,
  estimateFor,
  onSelect,
  onToggleFavorite,
}: {
  nearby: readonly PlaceStore[];
  stores: readonly SavedStore[];
  savedIds: ReadonlySet<string>;
  myStoreId: string | null;
  actionBusy: boolean;
  estimateFor: (placeId: string) => string | null;
  onSelect: (store: PlaceStore) => void;
  onToggleFavorite: (store: PlaceStore) => void;
}) {
  return (
    <>
      {nearby.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <h3 className="m-0 text-overline uppercase text-muted">Nearby</h3>
          <div className="shop-store-rail" role="list" aria-label="Stores near you">
            {nearby.map((store) => {
              const isSaved = savedIds.has(store.id);
              return (
                <div key={store.id} role="listitem" className="shop-store-tile">
                  <div className="flex items-start justify-between gap-2">
                    <span className="shop-store-badge" aria-hidden="true">{storeInitials(store.name)}</span>
                    <button
                      type="button"
                      disabled={actionBusy}
                      aria-pressed={isSaved}
                      aria-label={isSaved ? `Unsave ${store.name}` : `Save ${store.name}`}
                      onClick={() => onToggleFavorite(store)}
                      className="tap -mr-2 -mt-2 flex h-11 w-11 items-center justify-center rounded-full text-charcoal"
                    >
                      <Heart size={16} aria-hidden="true" fill={isSaved ? "currentColor" : "none"} />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelect(store)}
                    className="tap flex min-h-11 flex-col items-start justify-center rounded-xl text-left"
                  >
                    <span className="w-full truncate text-caption font-semibold text-charcoal">{store.name}</span>
                    <span className="text-tiny text-muted">{distanceLabel(store.distanceM)}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {stores.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <h3 className="m-0 text-overline uppercase text-muted">Your saved stores</h3>
          <ul className="shop-divided-list m-0 flex list-none flex-col gap-2 p-0" aria-label="Saved stores">
            {stores.map((store) => {
              const place = savedToPlace(store);
              const isMine = store.placeId === myStoreId;
              const est = estimateFor(store.placeId);
              return (
                <li
                  key={store.placeId}
                  className="flex min-h-12 items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => onSelect(place)}
                    className="tap flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-xl text-left"
                  >
                    <span className="shop-store-badge" aria-hidden="true">{storeInitials(store.name)}</span>
                    <span className="flex min-w-0 flex-col">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-caption font-semibold text-charcoal">{store.name}</span>
                        {isMine && <Tag tone="olive">My store</Tag>}
                      </span>
                      {est && <span className="truncate text-tiny text-muted">{est}</span>}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    aria-pressed
                    aria-label={`Remove ${store.name} from saved stores`}
                    onClick={() => onToggleFavorite(place)}
                    className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-charcoal"
                  >
                    <Heart size={18} aria-hidden="true" fill="currentColor" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}
