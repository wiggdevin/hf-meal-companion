"use client";
import type { ReactNode } from "react";
import AisleChips from "@/components/shopping/AisleChips";
import type { StoreGroup } from "@/lib/shopping/by-store";

export const domSafe = (text: string) =>
  [...text].map((ch) => /[a-zA-Z0-9]/.test(ch) ? ch : `_${ch.codePointAt(0)!.toString(16)}_`).join("");

/** Shopping list grouped by saved store, with sections in each store's walk order. */
export default function StoreGroups<T>({ groups, idPrefix, row }: {
  groups: readonly StoreGroup<T>[]; idPrefix: string; row: (item: T) => ReactNode;
}) {
  const storeId = (k: string) => `${idPrefix}-store-${domSafe(k)}`;
  return <><AisleChips groups={groups.map((g) => ({ aisle: g.key, label: g.label, count: g.count }))} sectionId={storeId} />
    {groups.map((g) => <section key={g.key} id={storeId(g.key)} aria-label={g.label} className="flex scroll-mt-4 flex-col gap-1">
      <h3 className="m-0 pb-1 text-overline uppercase text-muted">{g.label}</h3>
      {g.sections.map((s) => <section key={s.aisle} id={`${storeId(g.key)}-${s.aisle}`} aria-label={`${g.label}: ${s.label}`}
        className="flex flex-col"><h4 className="m-0 pb-1 text-caption text-muted">{s.label}</h4>
        <ul className="m-0 flex list-none flex-col p-0">{s.items.map(row)}</ul></section>)}</section>)}</>;
}
