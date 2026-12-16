"use client";

import { ExternalLink, Heart } from "lucide-react";
import Button from "@/components/ui/Button";
import CloseButton from "@/components/ui/CloseButton";
import Tag from "@/components/ui/Tag";
import { distanceLabel } from "@/lib/shopping/distance";
import type { PlaceStore } from "@/lib/shopping/contracts";

export type StoreCardProps = {
  store: PlaceStore;
  isSaved: boolean;
  isMyStore: boolean;
  estimatedLabel?: string | null;
  busy?: boolean;
  onToggleFavorite: (store: PlaceStore) => void;
  onSetAsMyStore?: (store: PlaceStore) => void;
  onClose: () => void;
};

/**
 * Floating Subway-style store card raised when a marker is tapped on StoreMap (Blueprint §3.5).
 * Shows name, distance, estimated list total at this store, ♥ saved toggle, "Set as my store",
 * and OpenStreetMap "Directions".
 */
export default function StoreCard({
  store,
  isSaved,
  isMyStore,
  estimatedLabel,
  busy = false,
  onToggleFavorite,
  onSetAsMyStore,
  onClose,
}: StoreCardProps) {
  const distance = store.distanceM > 0 ? distanceLabel(store.distanceM) : null;
  const directionsUrl = `https://www.openstreetmap.org/?mlat=${encodeURIComponent(String(store.lat))}&mlon=${encodeURIComponent(String(store.lon))}#map=16/${encodeURIComponent(String(store.lat))}/${encodeURIComponent(String(store.lon))}`;

  return (
    <div
      className="shop-store-overlay flex flex-col gap-2"
      role="region"
      aria-label={`Selected store: ${store.name}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="m-0 truncate text-body font-semibold text-charcoal">{store.name}</h3>
            {isMyStore && <Tag tone="olive">My store</Tag>}
          </div>
          <p className="m-0 text-tiny text-muted">
            {[distance, estimatedLabel].filter(Boolean).join(" · ") || "Saved grocery store"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={busy}
            aria-pressed={isSaved}
            aria-label={isSaved ? `Remove ${store.name} from favorites` : `Save ${store.name} to favorites`}
            onClick={() => onToggleFavorite(store)}
            className="tap flex h-11 w-11 items-center justify-center rounded-full text-charcoal"
          >
            <Heart
              size={18}
              aria-hidden="true"
              fill={isSaved ? "currentColor" : "none"}
            />
          </button>
          <CloseButton onClick={onClose} label={`Close ${store.name} details`} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {onSetAsMyStore && !isMyStore && (
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={busy}
            onClick={() => onSetAsMyStore(store)}
          >
            Set as my store
          </Button>
        )}
        <a
          href={directionsUrl}
          target="_blank"
          rel="noreferrer"
          className="tap inline-flex min-h-11 items-center gap-1.5 rounded-full border border-hairline px-3.5 text-caption font-medium text-charcoal no-underline"
        >
          <span>Directions</span>
          <ExternalLink size={14} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}
