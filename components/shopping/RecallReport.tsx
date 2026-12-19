"use client";
import { useId, useState } from "react";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import Tag from "@/components/ui/Tag";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";

export const RECALL_TAG = "Recall report";
export const RECALL_INTRO = "An FDA enforcement report names this product. Check the lot and date on your package.";
export const RecallTag = () => <Tag tone="yellow">{RECALL_TAG}</Tag>;

export function RecallDetail({ alerts }: { alerts: readonly RecallReportAlert[] }) {
  return <div className="flex flex-col gap-3 text-caption text-graphite">
    <p className="m-0">{RECALL_INTRO}</p>
    {alerts.map((a) => <div key={a.recallNumber} className="flex flex-col gap-1">
      {a.codeInfo && <p className="m-0">FDA scope: {a.codeInfo}</p>}
      {a.reason && <p className="m-0">Reason: {a.reason}</p>}
      <p className="m-0">{[a.classification, a.status, a.reportDate].filter(Boolean).join(" · ")}</p>
      <a href={a.link} target="_blank" rel="noreferrer noopener" className="underline">FDA record {a.recallNumber}</a>
    </div>)}
  </div>;
}

/** Expandable FDA recall report tag for pantry or list rows. */
export default function RecallReport({ name, alerts }: { name: string; alerts: readonly RecallReportAlert[] }) {
  const [open, setOpen] = useState(false);
  const panelId = `${useId().replace(/:/g, "")}-recall`;
  if (!alerts.length) return null;
  return <div className="flex flex-col gap-1">
    <button type="button" aria-expanded={open} aria-controls={panelId} aria-label={`${RECALL_TAG} for ${name}`}
      onClick={() => setOpen((v) => !v)} className="tap flex min-h-11 items-center self-start"><RecallTag /></button>
    <DisclosurePanel id={panelId} open={open} keepMounted={false}><RecallDetail alerts={alerts} /></DisclosurePanel>
  </div>;
}
