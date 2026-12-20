"use client";
import { Pill } from "@/components/Sheet";

export default function AisleChips({ groups, sectionId }: {
  groups: readonly { aisle: string; label: string; count: number }[];
  sectionId: (aisle: string) => string;
}) {
  if (groups.length < 2) return null;
  return <nav aria-label="Jump to a section" className="flex flex-wrap gap-2">
    {groups.map((g) => <Pill key={g.aisle} onClick={() => document.getElementById(sectionId(g.aisle))
      ?.scrollIntoView?.({ block: "start", behavior: "smooth" })}>{g.label} {g.count}</Pill>)}
  </nav>;
}
