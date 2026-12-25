"use client";
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { PlaceStore } from "@/lib/shopping/contracts";
import styles from "./StoreMap.module.css";

export const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const ATTRIBUTION = "© OpenStreetMap contributors";
export const TWO_FINGER_HINT = "Use two fingers to move the map";
/** The map opens on the closest stores. The others are one zoom away. */
const FIRST_VIEW = 8;
const isTouch = () => typeof window !== "undefined"
  && ("ontouchstart" in window || (typeof navigator !== "undefined" && navigator.maxTouchPoints > 0));
type Rank = 1 | 2 | null;
const pinIcon = (rank: Rank) => L.divIcon({
  className: styles.marker, iconSize: [44, 44], iconAnchor: [22, 22],
  html: `<span class="${styles.pin}${rank === 1 ? ` ${styles.pinMain}` : rank === 2 ? ` ${styles.pinSecond}` : ""}" aria-hidden="true">${rank ?? ""}</span>`,
});

export type StoreMapProps = {
  center: { lat: number; lon: number }; stores: PlaceStore[];
  /** The store to shop at, pin 1, and the one close to it, pin 2. */
  mainId: string | null; secondId: string | null; onPick: (store: PlaceStore) => void;
};

/** Client-only Leaflet/OpenStreetMap view of the stores nearby. A tap on a pin picks that store. */
export default function StoreMap({ center, stores, mainId, secondId, onPick }: StoreMapProps) {
  const box = useRef<HTMLDivElement | null>(null), map = useRef<L.Map | null>(null);
  const markers = useRef(new Map<string, L.Marker>()), pick = useRef(onPick);
  const [touch] = useState(isTouch), [hint, setHint] = useState(false);

  useEffect(() => { pick.current = onPick; }, [onPick]);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const view = L.map(el, { center: [center.lat, center.lon], zoom: 14, minZoom: 10, maxZoom: 17,
      attributionControl: false, zoomControl: !touch, scrollWheelZoom: false, dragging: !touch, touchZoom: true });
    L.tileLayer(TILE_URL, { minZoom: 10, maxZoom: 17, attribution: ATTRIBUTION }).addTo(view);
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
    if (touch) { el.addEventListener("touchmove", onStart, { passive: true }); el.addEventListener("touchend", onEnd, { passive: true }); }
    return () => {
      if (frame !== null) cancelAnimationFrame(frame); clearTimeout(settled); if (timer) clearTimeout(timer);
      window.removeEventListener("resize", inv); el.removeEventListener("touchmove", onStart);
      el.removeEventListener("touchend", onEnd); owned.clear(); view.remove(); map.current = null;
    };
  }, [center.lat, center.lon, touch]);
  useEffect(() => {
    const view = map.current; if (!view) return;
    const ids = new Set(stores.map((s) => s.id));
    for (const [id, m] of markers.current) if (!ids.has(id)) { m.remove(); markers.current.delete(id); }
    for (const s of stores) {
      const rank: Rank = s.id === mainId ? 1 : s.id === secondId ? 2 : null, icon = pinIcon(rank), z = rank === 1 ? 1000 : rank === 2 ? 500 : 0;
      const ex = markers.current.get(s.id);
      if (ex) { ex.setIcon(icon); ex.setZIndexOffset(z); continue; }
      const m = L.marker([s.lat, s.lon], { icon, title: s.name, alt: s.name, zIndexOffset: z }).addTo(view);
      m.on("click", () => pick.current(s));
      m.on("keydown", (e) => {
        const key = (e as unknown as L.LeafletKeyboardEvent).originalEvent;
        if (key.key === "Enter" || key.key === " ") { key.preventDefault(); pick.current(s); }
      });
      markers.current.set(s.id, m);
    }
  }, [stores, mainId, secondId, center.lat, center.lon]);
  useEffect(() => {
    if (!map.current || !stores.length) return;
    const near = [...stores].sort((a, b) => a.distanceM - b.distanceM);
    const shown = near.filter((s, i) => i < FIRST_VIEW || s.id === mainId || s.id === secondId);
    map.current.fitBounds(L.latLngBounds([[center.lat, center.lon], ...shown.map((s) => [s.lat, s.lon] as [number, number])]).pad(0.12), { maxZoom: 16 });
  }, [stores, mainId, secondId, center.lat, center.lon]);

  return <div className={styles.frame}>
    <div ref={box} className={styles.map} role="application" aria-label="Map of stores nearby" />
    {touch && <p aria-hidden="true" className={`${styles.hint} ${hint ? styles.hintOn : ""} m-0 text-body`}>{TWO_FINGER_HINT}</p>}
    <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer"
      className={`${styles.attribution} text-tiny`}>{ATTRIBUTION}</a>
  </div>;
}
