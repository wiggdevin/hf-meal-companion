"use client";

import type { ReactNode } from "react";
import { useAppearance } from "@/components/dash/use-appearance";

export function Kit({ children, screen = "", className = "" }: {
  children: ReactNode; screen?: string; className?: string;
}) {
  const { look } = useAppearance();
  return <div className={`jados ${className}`}><div className={`kit ${look} ${screen}`}>{children}</div></div>;
}

export function Icon({ name, size = 22 }: { name: string; size?: number }) {
  return <svg aria-hidden="true" className="ico" width={size} height={size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="var(--stroke,1.9)" strokeLinecap="round" strokeLinejoin="round">
    <use href={`/jados/symbols.svg#${name}`} />
  </svg>;
}

export function Wordmark() {
  const { look } = useAppearance();
  return <span className="logo" aria-label="JADOS">{look === "b" ? "JADOS" : "jados"}</span>;
}

/** All art is local, compiled from the supplied vector drawings. */
export function Art({ name, className }: { name: string; className: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- scale vectors natively
  return <img className={className} alt="" src={`/jados/${name}.svg`} />;
}

export function Runner() {
  const { look } = useAppearance();
  return <div className="scene"><Art name={`sky-${look}`} className="sky" />
    <Art name={`runner-${look}`} className="jumper" /></div>;
}

export function Avatar({ seed = "" }: { seed?: string }) {
  const index = Array.from(seed).reduce((n, c) => (n + c.charCodeAt(0)) % 6, 0);
  return <span className="avatar"><Art name={`avatar-${index}`} className="portrait" /></span>;
}
