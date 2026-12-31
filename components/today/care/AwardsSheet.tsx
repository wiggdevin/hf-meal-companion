"use client";

import Image from "next/image";
import { useEffect, useId, useState } from "react";
import Sheet from "@/components/Sheet";
import { LISTED_AWARDS, MATERIAL_ART, type Award } from "@/components/today/care/awards";
import { readAwards } from "@/components/today/care/care-api";
import { named } from "@/components/today/island/mascots";
import { useMascot } from "@/components/today/island/well-pet";
import Notice from "@/components/ui/Notice";

const dayText = (day: string) => {
  const at = new Date(`${day}T12:00:00`), thisYear = at.getFullYear() === new Date().getFullYear();
  return at.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(thisYear ? {} : { year: "numeric" }) });
};

function Group({ title, awards, meta, days }: { title: string; awards: readonly Award[]; meta: (a: Award) => string; days?: Record<string, string> }) {
  const id = useId();
  return <section aria-labelledby={id} className="flex flex-col gap-1">
    <h3 id={id} className="m-0 text-body font-semibold text-charcoal">{title}</h3>
    {awards.length === 0 ? <p className="m-0 text-caption text-muted">None yet.</p>
      : <ul aria-labelledby={id} className="m-0 flex list-none flex-col divide-y divide-hairline p-0">{awards.map((a) => (
        <li key={a.key} className="flex min-h-12 items-center gap-3 py-2">
          {days && <Image src={MATERIAL_ART[a.material]} alt="" width={64} height={64} sizes="32px" className="size-8 shrink-0 object-contain" />}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-body font-medium text-charcoal">{a.title}</span><span className="text-tiny text-muted">{meta(a)}</span></span>
          {days && <span className="shrink-0 text-tiny text-muted">{dayText(days[a.key])}</span>}
        </li>))}</ul>}
  </section>;
}

/** The awards that the account has, the newest first, and the open ones with what earns them. */
export default function AwardsSheet({ onClose }: { onClose: () => void }) {
  const mascot = useMascot(), [days, setDays] = useState<Record<string, string> | "failed" | null>(null), [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    void readAwards().then((ans) => { if (live) setDays(ans); });
    return () => { live = false; };
  }, [tries]);

  const body = () => {
    if (days === null) return <p role="status" className="m-0 text-caption text-muted">Loading your awards…</p>;
    if (days === "failed") return <Notice tone="error" title="Your awards did not load."
      action={{ label: "Try again", onClick: () => { setDays(null); setTries((n) => n + 1); } }}>Check your connection. No award is lost.</Notice>;
    const earned = LISTED_AWARDS.filter((a) => days[a.key]).sort((a, b) => days[b.key].localeCompare(days[a.key]));
    const open = LISTED_AWARDS.filter((a) => !days[a.key]);
    return <div className="flex flex-col gap-5">
      <Group title="Earned" awards={earned} meta={(a) => named(a.line, mascot)} days={days} />
      {open.length > 0 && <Group title="Still open" awards={open} meta={(a) => a.trigger} />}
    </div>;
  };
  return <Sheet title="Awards" onClose={onClose}>{body()}</Sheet>;
}
