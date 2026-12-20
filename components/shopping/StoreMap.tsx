"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { MAX_STORES } from "@/lib/shopping/build-flow";
import type { PlaceStore } from "@/lib/shopping/contracts";
import { distanceLabel } from "@/lib/shopping/distance";
import styles from "./StoreMap.module.css";

export { distanceLabel };
export const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const ATTRIBUTION = "© OpenStreetMap contributors";
export const TWO_FINGER_HINT = "Use two fingers to move the map";
const isTouch = () => typeof window !== "undefined"
  && ("ontouchstart" in window || (typeof navigator !== "undefined" && navigator.maxTouchPoints > 0));
const pinIcon = (picked: boolean) => L.divIcon({
  className: styles.marker, iconSize: [44, 44], iconAnchor: [22, 22],
  html: `<span class="${styles.pin}${picked ? ` ${styles.pinPicked}` : ""}" aria-hidden="true">${picked ? "✓" : ""}</span>`,
});

export type StoreMapProps = {
  center: { lat: number; lon: number }; stores: PlaceStore[]; pickedIds: string[];
  onToggle: (store: PlaceStore) => void; onMarkerSelect?: (store: PlaceStore) => void;
  overlay?: ReactNode; tall?: boolean; hideRows?: boolean;
};

/** Client-only Leaflet/OpenStreetMap nearby-store picker with two-finger mobile gesture hint. */
export default function StoreMap({
  center, stores, pickedIds, onToggle, onMarkerSelect, overlay, tall = false, hideRows = false,
}: StoreMapProps) {
  const box = useRef<HTMLDivElement | null>(null); const map = useRef<L.Map | null>(null);
  const markers = useRef(new Map<string, L.Marker>()); const latest = useRef({ onToggle, onMarkerSelect, pickedIds });
  const [touch] = useState(isTouch); const [hint, setHint] = useState(false);
  const full = pickedIds.length >= MAX_STORES;

  useEffect(() => { latest.current = { onToggle, onMarkerSelect, pickedIds }; }, [onToggle, onMarkerSelect, pickedIds]);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const view = L.map(el, { center: [center.lat, center.lon], zoom: 14, minZoom: 12, maxZoom: 17,
      attributionControl: false, scrollWheelZoom: false, dragging: !touch, touchZoom: true });
    L.tileLayer(TILE_URL, { minZoom: 12, maxZoom: 17, attribution: ATTRIBUTION }).addTo(view);
    map.current = view; const owned = markers.current;
    const inv = () => { view.invalidateSize(); };
    const frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame(inv) : null;
    const settled = setTimeout(inv, 400); window.addEventListener("resize", inv);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onStart = (e: TouchEvent) => {
      if (e.touches.length >= 2) { view.dragging.enable(); setHint(false); return; }
      view.dragging.disable(); setHint(true);
      if (timer) clearTimeout(timer); timer = setTimeout(() => setHint(false), 1500);
    };
    const onEnd = (e: TouchEvent) => { if (e.touches.length < 2) view.dragging.disable(); };
    if (touch) { el.addEventListener("touchstart", onStart, { passive: true }); el.addEventListener("touchend", onEnd, { passive: true }); }
    return () => {
      if (frame !== null) cancelAnimationFrame(frame); clearTimeout(settled); if (timer) clearTimeout(timer);
      window.removeEventListener("resize", inv); el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchend", onEnd); owned.clear(); view.remove(); map.current = null;
    };
  }, [center.lat, center.lon, touch]);
  useEffect(() => {
    const view = map.current; if (!view) return;
    const ids = new Set(stores.map((s) => s.id));
    for (const [id, m] of markers.current) if (!ids.has(id)) { m.remove(); markers.current.delete(id); }
    for (const s of stores) {
      const picked = pickedIds.includes(s.id); const ex = markers.current.get(s.id);
      if (ex) { ex.setIcon(pinIcon(picked)); continue; }
      const m = L.marker([s.lat, s.lon], { icon: pinIcon(picked), title: s.name, alt: s.name }).addTo(view);
      m.on("click", () => {
        const cur = latest.current;
        if (cur.onMarkerSelect) cur.onMarkerSelect(s);
        else if (cur.pickedIds.includes(s.id) || cur.pickedIds.length < MAX_STORES) cur.onToggle(s);
      });
      markers.current.set(s.id, m);
    }
  }, [stores, pickedIds]);
  useEffect(() => {
    if (map.current && stores.length) map.current.fitBounds(
      L.latLngBounds(stores.map((s) => [s.lat, s.lon] as [number, number])).pad(0.2), { maxZoom: 16 });
  }, [stores]);

  return <div className={`flex flex-col gap-2 ${tall ? "shop-map-tall" : ""}`}>
    <div className={styles.frame}>
      <div ref={box} className={styles.map} role="application" aria-label="Map of stores nearby" />
      {touch && <p aria-hidden="true" className={`${styles.hint} ${hint ? styles.hintOn : ""} m-0 text-body`}>{TWO_FINGER_HINT}</p>}
      {overlay}
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer"
        className={`${styles.attribution} text-tiny`}>{ATTRIBUTION}</a>
    </div>
    {touch && <p className="m-0 text-caption text-muted">{TWO_FINGER_HINT}.</p>}
    {!hideRows && <>
      <p className="m-0 text-caption text-muted" aria-live="polite">
        {full ? `${MAX_STORES} of ${MAX_STORES} picked. Unpick one to choose another.` : `Pick up to ${MAX_STORES} stores.`}</p>
      <ul className={styles.rows} aria-label="Stores nearby">{stores.map((s) => {
        const on = pickedIds.includes(s.id);
        return <li key={s.id}><button type="button" className={`${styles.row} tap`} aria-pressed={on}
          disabled={!on && full} onClick={() => onToggle(s)}>
          <span aria-hidden="true" className={`${styles.check} ${on ? styles.checkOn : ""}`}>{on ? "✓" : ""}</span>
          <span className="min-w-0 flex-1 truncate text-body text-charcoal">{s.name}</span>
          <span className="shrink-0 text-caption text-muted">{distanceLabel(s.distanceM)}</span>
        </button></li>;
      })}</ul>
    </>}
  </div>;
}
