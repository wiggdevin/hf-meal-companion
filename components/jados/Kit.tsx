"use client";

import type { ReactNode, RefObject } from "react";
import { useAppearance } from "@/components/dash/use-appearance";
import { dismissSheet, pullSheet } from "./phone-motion";

export const Kit = ({ children, screen = "", className = "" }: { children: ReactNode; screen?: string; className?: string }) => {
  const { look } = useAppearance();
  return <div className={`jados ${className}`}><div className={`kit ${look} ${screen}`}>{children}</div></div>;
};
export const Icon = ({ name, size = 22 }: { name: string; size?: number }) => (
  <svg aria-hidden="true" className="ico" width={size} height={size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="var(--stroke,1.9)" strokeLinecap="round" strokeLinejoin="round">
    <use href={`/jados/symbols.svg#${name}`} /></svg>
);
export const Wordmark = () => {
  const { look } = useAppearance();
  return <span className="logo" aria-label="JADOS">{look === "b" ? "JADOS" : "jados"}</span>;
};
export const Art = ({ name, className }: { name: string; className: string }) => (
  // eslint-disable-next-line @next/next/no-img-element -- scale vectors natively
  <img className={className} alt="" src={`/jados/${name}.svg`} />
);
export const Runner = () => {
  const { look } = useAppearance();
  return <div className="scene"><Art name={`sky-${look}`} className="sky" /><Art name={`runner-${look}`} className="jumper" /></div>;
};
export const Avatar = ({ seed = "" }: { seed?: string }) => (
  <span className="avatar">
    <Art name={`avatar-${Array.from(seed).reduce((n, c) => (n + c.charCodeAt(0)) % 6, 0)}`} className="portrait" /></span>
);
export const PassSheet = ({ dialogRef, title, titleId, ariaLabel, sheetClass = "", onClose, children }: {
  dialogRef: RefObject<HTMLDialogElement | null>; title: ReactNode; titleId: string;
  ariaLabel?: string; sheetClass?: string; onClose: () => void; children: ReactNode;
}) => <dialog ref={dialogRef} className="pass-sheet" aria-modal="true" aria-labelledby={title ? titleId : undefined}
  aria-label={title ? undefined : ariaLabel} onClose={onClose}
  onClick={(e) => { if (e.target === dialogRef.current) dismissSheet(dialogRef.current); }}>
  <div className={sheetClass ? `sheet ${sheetClass}` : "sheet"}>
    <div className="sheetTitle" data-pull-handle="" onPointerDown={pullSheet}><span id={titleId}>{title}</span>
      <button type="button" aria-label="Close" onClick={() => dismissSheet(dialogRef.current)}><Icon name="x" /></button></div>
    {children}</div></dialog>;
