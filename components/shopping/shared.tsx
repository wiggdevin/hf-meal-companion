"use client";
import { useState, type ReactNode } from "react";
import Chip from "@/components/ui/Chip";
import { isNetworkMessage } from "@/lib/errors/user-message";

export const errMsg = (c: unknown, fb: string) => c instanceof Error && c.message && !isNetworkMessage(c.message) ? c.message : fb;

export function useBusyError() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(work: () => Promise<void>, fb: string) {
    setBusy(true); setError(null);
    try { await work(); } catch (c) { setError(errMsg(c, fb)); } finally { setBusy(false); }
  }
  return { busy, error, setError, run };
}
export const ShopCard = ({ label, card, children }: { label: string; card?: string; children: ReactNode }) => (
  <section className="shell" aria-label={label} data-primary-card={card}>
    <div className="surface flex flex-col gap-3 p-4">{children}</div>
  </section>
);
export const ChipGroup = <T extends string | number>({ label, options, selected, disabled, className = "flex-wrap", onPick }: {
  label: string; options: readonly { value: T; label: string; disabled?: boolean }[];
  selected: (v: T) => boolean; disabled?: boolean; className?: string; onPick: (v: T) => void;
}) => (
  <div className={`pill-in flex gap-1 ${className}`} role="group" aria-label={label}>
    {options.map((o) => <Chip key={String(o.value)} selected={selected(o.value)}
      disabled={disabled || o.disabled} onClick={() => onPick(o.value)}>{o.label}</Chip>)}
  </div>
);
