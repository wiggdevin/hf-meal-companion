"use client";
import type { Ref } from "react";

export const CloseIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>;
export default function CloseButton({ onClick, label = "Close", disabled, buttonRef, className = "", onPhoto = false }: {
  onClick: () => void; onPhoto?: boolean; label?: string; disabled?: boolean; buttonRef?: Ref<HTMLButtonElement>; className?: string;
}) {
  return <button ref={buttonRef} type="button" onClick={onClick} aria-label={label} disabled={disabled}
    className={`${onPhoto ? "photo-close" : "sheet-close"} tap flex shrink-0 items-center justify-center disabled:opacity-40 ${className}`}>
    <CloseIcon /></button>;
}
