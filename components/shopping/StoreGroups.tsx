"use client";

import type { ReactNode } from "react";
import AisleChips from "@/components/shopping/AisleChips";
import { type StoreGroup } from "@/lib/shopping/by-store";

/**
 * An id part from free text, one text to one part: every character that is not a letter or a digit
 * becomes `_`, its code in hex and `_`. The result has no `-`, so a section's `-<aisle>` suffix can
 * never be read as part of a store, and two different keys never share an anchor.
 */
export const domSafe = (text: string): string =>
  [...text].map((ch) => /[a-zA-Z0-9]/.test(ch) ? ch : `_${ch.codePointAt(0)!.toString(16)}_`).join("");

/**
 * The list by store (2a S8): one group per saved store with open lines, then "No store". Inside a
 * group the sections follow that store's walk order. Every id carries the store key, so the same
 * aisle in two stores is two anchors.
 */
export default function StoreGroups<T>({ groups, idPrefix, row }: {
  groups: readonly StoreGroup<T>[]; idPrefix: string; row: (item: T) => ReactNode;
}) {
  const storeId = (key: string) => `${idPrefix}-store-${domSafe(key)}`;
  return <>
    <AisleChips groups={groups.map((group) => ({ aisle: group.key, label: group.label, count: group.count }))}
      sectionId={storeId} />
    {groups.map((group) => <section key={group.key} id={storeId(group.key)} aria-label={group.label}
      className="flex scroll-mt-4 flex-col gap-1">
      <h3 className="m-0 pb-1 text-overline uppercase text-muted">{group.label}</h3>
      {group.sections.map((section) => <section key={section.aisle}
        id={`${storeId(group.key)}-${section.aisle}`} aria-label={`${group.label}: ${section.label}`}
        className="flex flex-col">
        <h4 className="m-0 pb-1 text-caption text-muted">{section.label}</h4>
        <ul className="m-0 flex list-none flex-col p-0">{section.items.map(row)}</ul>
      </section>)}
    </section>)}
  </>;
}
