"use client";

import { Pill } from "@/components/Sheet";

/** S5: one jump button per aisle with open lines. The row wraps; it never scrolls sideways. */
export default function AisleChips({ groups, sectionId }: {
  groups: readonly { aisle: string; label: string; count: number }[];
  sectionId: (aisle: string) => string;
}) {
  if (groups.length < 2) return null;
  return <nav aria-label="Jump to a section" className="flex flex-wrap gap-2">
    {groups.map((group) => <Pill key={group.aisle} onClick={() => document.getElementById(sectionId(group.aisle))
      ?.scrollIntoView?.({ block: "start", behavior: "smooth" })}>{group.label} {group.count}</Pill>)}
  </nav>;
}
