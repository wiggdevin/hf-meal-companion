"use client";

import { Fragment, useId, useState, type ReactNode } from "react";
import { DisclosureChevron, DisclosurePanel } from "@/components/ui/Disclosure";

export const LIST_LIMIT = 6;
export type ListAdd = { label: string; onAdd: () => void };

export default function CappedList<T>({
  items, keyOf, render, limit = LIST_LIMIT, className = "flex flex-col", divided = false, label, add, inset = "",
}: {
  items: readonly T[]; keyOf: (item: T) => string; render: (item: T, at: { last: boolean }) => ReactNode;
  limit?: number; className?: string; divided?: boolean; label?: string; add?: ListAdd; inset?: string;
}) {
  const [open, setOpen] = useState(false);
  const panelId = `${useId().replace(/:/g, "")}-more`;
  const head = items.slice(0, limit);
  const rest = items.slice(limit);
  const draw = (run: readonly T[], tail: boolean) => run.map((item, i) => (
    <Fragment key={keyOf(item)}>{render(item, { last: tail && i === run.length - 1 })}</Fragment>
  ));
  const toggle = rest.length > 0 ? (
    <button type="button" data-show-all aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((v) => !v)}
      className={`tap flex min-h-11 w-full min-w-0 items-center justify-center gap-1.5 text-caption text-muted ${!add && divided && open ? "border-t border-hairline" : ""}`}>
      <span className="whitespace-nowrap">{open ? "Show fewer" : `Show all ${items.length}`}</span>
      {label && <span className="sr-only">{label}</span>}
      <DisclosureChevron open={open} size={16} />
    </button>
  ) : null;
  return (
    <div className="flex min-w-0 flex-col">
      <div className={inset || undefined}>
        <div className={className}>{draw(head, rest.length === 0 || (add !== undefined && !open))}</div>
        {rest.length > 0 && <DisclosurePanel id={panelId} open={open} className={className}>{draw(rest, true)}</DisclosurePanel>}
      </div>
      {add ? <ListFooter toggle={toggle} add={add} /> : toggle}
    </div>
  );
}

export function ListFooter({ toggle = null, add }: { toggle?: ReactNode; add: ListAdd }) {
  return (
    <div data-list-footer data-split={toggle ? "true" : "false"} className={`grid min-h-11 border-t border-hairline ${toggle ? "grid-cols-2" : "grid-cols-1"}`}>
      {toggle}
      <button type="button" data-category-add aria-label={add.label} onClick={add.onAdd}
        className={`tap flex min-h-11 w-full items-center justify-center text-caption font-semibold text-link ${toggle ? "border-l border-hairline" : ""}`}>
        Add
      </button>
    </div>
  );
}
