"use client";

import type { ReactNode } from "react";
import { X } from "lucide-react";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import RecallReport from "@/components/shopping/RecallReport";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import type { PantryItem } from "@/lib/shopping/types";

/** S4 Pantry panel: what the person has, each removable, then the photo capture and B4 extras. */
export default function PantryPanel({ pantry, removing, onRemove, error, capture, children, recalls }: {
  pantry: readonly PantryItem[];
  removing: ReadonlySet<string>;
  onRemove?: (item: PantryItem) => void;
  error: string | null;
  capture?: ReactNode;
  children?: ReactNode;
  /** S9: FDA recall reports by pantry item id (a report to check, never a verdict). */
  recalls?: ReadonlyMap<string, readonly RecallReportAlert[]>;
}) {
  return <section className="shell" aria-label="Have already"><div className="surface flex flex-col gap-3 p-4">
    <h2 className="m-0 text-title font-semibold">Have already</h2>
    {children}
    {pantry.length === 0 && <p className="ground-muted m-0 text-sm">Nothing in your pantry yet.</p>}
    {pantry.length > 0 && <ul className="m-0 flex list-none flex-col p-0 text-sm">{pantry.map((item) => <li key={item.id}
      className="flex min-h-11 items-center justify-between gap-2">
      <span className="flex min-w-0 flex-col gap-1 py-1">
        <span>{item.name} · {item.confirmedGrams === null ? "quantity not confirmed" : `${item.confirmedGrams} g`}</span>
        <RuleMark mark={item.ruleMark} className="flex-wrap" />
        <RecallReport name={item.name} alerts={recalls?.get(item.id) ?? []} /></span>
      {onRemove && <button type="button" aria-label={`Remove ${item.name} from Have already`}
        disabled={removing.has(item.id)} aria-busy={removing.has(item.id) || undefined}
        onClick={() => onRemove(item)}
        className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted"><X size={16} aria-hidden="true" /></button>}
    </li>)}</ul>}
    {error && <Notice tone="error" title={error} />}
    {capture}
  </div></section>;
}
