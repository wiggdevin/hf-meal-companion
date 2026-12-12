"use client";

import { useId, useState } from "react";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import Tag from "@/components/ui/Tag";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";

/**
 * S9: an FDA enforcement report names this product (Phase 20 2a, spec D9). The words are a report
 * to check against the package, never a verdict: the tag says "Recall report", the scope and the
 * reason are FDA's own, and nothing here says the food in the home is affected.
 */
export const RECALL_TAG = "Recall report";
export const RECALL_INTRO = "An FDA enforcement report names this product. Check the lot and date on your package.";

export function RecallTag() {
  return <Tag tone="yellow">{RECALL_TAG}</Tag>;
}

const when = (date: string | null) => (date ? date : null);

/** The disclosure text: scope, reason, class, status and date, and the FDA record link. */
export function RecallDetail({ alerts }: { alerts: readonly RecallReportAlert[] }) {
  return <div className="flex flex-col gap-3 text-caption text-graphite">
    <p className="m-0">{RECALL_INTRO}</p>
    {alerts.map((alert) => <div key={alert.recallNumber} className="flex flex-col gap-1">
      {alert.codeInfo && <p className="m-0">FDA scope: {alert.codeInfo}</p>}
      {alert.reason && <p className="m-0">Reason: {alert.reason}</p>}
      <p className="m-0">{[alert.classification, alert.status, when(alert.reportDate)].filter(Boolean).join(" · ")}</p>
      <a href={alert.link} target="_blank" rel="noreferrer noopener" className="underline">
        FDA record {alert.recallNumber}</a>
    </div>)}
  </div>;
}

/** The tag with its own details toggle, for a row that has no disclosure of its own (pantry). */
export default function RecallReport({ name, alerts }: { name: string; alerts: readonly RecallReportAlert[] }) {
  const [open, setOpen] = useState(false);
  const panelId = `${useId().replace(/:/g, "")}-recall`;
  if (alerts.length === 0) return null;
  return <div className="flex flex-col gap-1">
    <button type="button" aria-expanded={open} aria-controls={panelId} aria-label={`${RECALL_TAG} for ${name}`}
      onClick={() => setOpen((value) => !value)} className="tap flex min-h-11 items-center self-start">
      <RecallTag /></button>
    <DisclosurePanel id={panelId} open={open} keepMounted={false}><RecallDetail alerts={alerts} /></DisclosurePanel>
  </div>;
}
