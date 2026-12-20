"use client";
import { ExternalLink } from "lucide-react";
import { HeartBtn } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import CloseButton from "@/components/ui/CloseButton";
import Tag from "@/components/ui/Tag";
import type { PlaceStore } from "@/lib/shopping/contracts";
import { distanceLabel } from "@/lib/shopping/distance";

export type StoreCardProps = {
  store: PlaceStore; isSaved: boolean; isMyStore: boolean; estimatedLabel?: string | null; busy?: boolean;
  onToggleFavorite: (store: PlaceStore) => void; onSetAsMyStore?: (store: PlaceStore) => void; onClose: () => void;
};
/** Floating map overlay card for a selected store. */
export default function StoreCard({
  store, isSaved, isMyStore, estimatedLabel, busy = false, onToggleFavorite, onSetAsMyStore, onClose,
}: StoreCardProps) {
  const lat = encodeURIComponent(String(store.lat)); const lon = encodeURIComponent(String(store.lon));
  const url = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`;
  const meta = [store.distanceM > 0 ? distanceLabel(store.distanceM) : null, estimatedLabel].filter(Boolean).join(" · ")
    || "Saved grocery store";
  return <div className="shop-store-overlay flex flex-col gap-2" role="region" aria-label={`Selected store: ${store.name}`}>
    <div className="flex items-start justify-between gap-2">
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <h3 className="m-0 truncate text-body font-semibold text-charcoal">{store.name}</h3>
          {isMyStore && <Tag tone="olive">My store</Tag>}
        </div>
        <p className="m-0 text-tiny text-muted">{meta}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <HeartBtn saved={isSaved} busy={busy} onClick={() => onToggleFavorite(store)}
          label={isSaved ? `Remove ${store.name} from favorites` : `Save ${store.name} to favorites`} />
        <CloseButton onClick={onClose} label={`Close ${store.name} details`} />
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {onSetAsMyStore && !isMyStore && <Button type="button" variant="primary" size="sm" disabled={busy}
        onClick={() => onSetAsMyStore(store)}>Set as my store</Button>}
      <a href={url} target="_blank" rel="noreferrer" className={
        "tap inline-flex min-h-11 items-center gap-1.5 rounded-full border border-hairline px-3.5"
        + " text-caption font-medium text-charcoal no-underline"}>
        <span>Directions</span><ExternalLink size={14} aria-hidden="true" /></a>
    </div>
  </div>;
}
