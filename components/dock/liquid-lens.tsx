"use client";

import { useEffect, useState } from "react";

type LensOptions = { bezel: number; rim: number; magX: number; magY: number };
export const LENS_DEFAULTS: LensOptions = { bezel: 22, rim: 16, magX: 0.09, magY: 0.2 };
export const LENS_PILL_ID = "dock-lens-pill";
export const LENS_ROUND_ID = "dock-lens-round";

export function lensOffset(px: number, py: number, w: number, h: number, o: LensOptions = LENS_DEFAULTS) {
  const r = h / 2, vx = px - Math.min(Math.max(px, r), w - r), vy = py - h / 2, len = Math.hypot(vx, vy), inside = r - len;
  if (inside <= 0) return { dx: 0, dy: 0 };
  let dx = -(px - w / 2) * o.magX, dy = -(py - h / 2) * o.magY;
  if (len > 0) {
    const t = Math.min(1, inside / o.bezel), e = Math.min(1, inside / 3);
    const bend = o.rim * (1 - t) ** 2.2 * e * e * (3 - 2 * e);
    dx += (-vx / len) * bend; dy += (-vy / len) * bend;
  }
  return { dx, dy };
}

function lensMapDataUrl(w: number, h: number, o: LensOptions = LENS_DEFAULTS): string | null {
  if (typeof document === "undefined" || w <= 0 || h <= 0) return null;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w); canvas.height = Math.round(h);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const image = ctx.createImageData(canvas.width, canvas.height);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(127.5 + v * 255)));
  for (let y = 0; y < canvas.height; y += 1) {
    for (let x = 0; x < canvas.width; x += 1) {
      const { dx, dy } = lensOffset(x + 0.5, y + 0.5, canvas.width, canvas.height, o), i = (y * canvas.width + x) * 4;
      image.data[i] = clamp(dx / canvas.width); image.data[i + 1] = clamp(dy / canvas.height);
      image.data[i + 2] = 128; image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}

const DISPERSION = [1, 0.965, 0.93] as const;
const CHANNEL = [0, 1, 2].map((c) => {
  const row = (r: number) => (r === c ? "0 0 0 0 0" : "0 0 0 0 0");
  return [0, 1, 2].map((r) => (r === c ? (c === 0 ? "1 0 0 0 0" : c === 1 ? "0 1 0 0 0" : "0 0 1 0 0") : row(r)))
    .concat("0 0 0 1 0").join("  ");
});

const LensFilter = ({ id, map }: { id: string; map: string }) => (
  <filter id={id} x="0" y="0" width="1" height="1" primitiveUnits="objectBoundingBox" colorInterpolationFilters="sRGB">
    <feImage href={map} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="map" />
    {DISPERSION.map((s, i) => <feDisplacementMap key={`d${i}`} in="SourceGraphic" in2="map" scale={s}
      xChannelSelector="R" yChannelSelector="G" result={`d${i}`} />)}
    {CHANNEL.map((values, i) => <feColorMatrix key={`c${i}`} in={`d${i}`} type="matrix" values={values} result={`c${i}`} />)}
    <feBlend in="c0" in2="c1" mode="screen" result="c01" /><feBlend in="c01" in2="c2" mode="screen" />
  </filter>
);

export function useLensing(): boolean {
  const [lensing, setLensing] = useState(false);
  useEffect(() => {
    const brands = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands ?? [];
    if (!brands.some((b) => /Chromium/i.test(b.brand))) return;
    const frame = requestAnimationFrame(() => setLensing(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return lensing;
}

export function LiquidLensFilters({ pillWidth, height }: { pillWidth: number; height: number }) {
  const [maps, setMaps] = useState<{ key: string; pill: string; round: string } | null>(null);
  const key = `${Math.round(pillWidth)}x${height}`;
  useEffect(() => {
    if (pillWidth <= 0 || maps?.key === key) return;
    const frame = requestAnimationFrame(() => {
      const pill = lensMapDataUrl(pillWidth, height), round = lensMapDataUrl(height, height);
      if (pill && round) setMaps({ key, pill, round });
    });
    return () => cancelAnimationFrame(frame);
  }, [key, pillWidth, height, maps?.key]);
  if (!maps) return null;
  return <svg aria-hidden="true" width="0" height="0" style={{ position: "absolute" }}>
    <LensFilter id={LENS_PILL_ID} map={maps.pill} /><LensFilter id={LENS_ROUND_ID} map={maps.round} />
  </svg>;
}
