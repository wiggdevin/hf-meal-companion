"use client";
import { useState } from "react";
import { ExternalLink } from "lucide-react";
import Sheet from "@/components/Sheet";
import { ChipGroup, useBusyError } from "@/components/shopping/shared";
import Button, { buttonClasses } from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import { createRetailerHandoffClient } from "@/lib/shopping/areas-handoff-client";
import { findRetailer, HANDOFF_CHANNELS, HANDOFF_NON_ORDER_WARNING, RETAILER_CATALOG, type HandoffChannel,
  type HandoffRequest, type HandoffSessionRecord, type RetailerHandoffPayload } from "@/lib/shopping/retailer-handoff";
import type { SavedStore } from "@/lib/shopping/saved-stores";

export type RetailerHandoffSheetProps = {
  periodId: string; stores: readonly SavedStore[]; onClose: () => void;
  prepareHandoff?: (req: HandoffRequest) => Promise<{ session: HandoffSessionRecord; handoff: RetailerHandoffPayload; isOrderReceipt: false }>;
};
const CH_LABEL: Record<HandoffChannel, string> = { pickup: "Pickup", delivery: "Delivery", in_store: "In-store" };

/** Audits a non-receipt retailer handoff after checking open lines against current food rules. */
export default function RetailerHandoffSheet({
  periodId, stores, onClose, prepareHandoff = createRetailerHandoffClient,
}: RetailerHandoffSheetProps) {
  const [retailerKey, setRetailerKey] = useState<string>(RETAILER_CATALOG[0].key);
  const [channel, setChannel] = useState<HandoffChannel>("pickup"); const [storePlaceId, setStorePlaceId] = useState("");
  const [prepared, setPrepared] = useState<{ choice: string; session: HandoffSessionRecord; handoff: RetailerHandoffPayload } | null>(null);
  const { busy, error, setError, run } = useBusyError();
  const retailer = findRetailer(retailerKey) ?? RETAILER_CATALOG[0];
  const supported = retailer.supportedChannels.includes(channel);
  // A basket or an error that comes late belongs to the choices it was asked for, not to the ones made since.
  const choice = JSON.stringify([retailerKey, channel, storePlaceId]), [asked, setAsked] = useState(choice);
  const h = prepared?.choice === choice ? prepared.handoff : null;
  const prepare = () => {
    setAsked(choice);
    if (!supported) { setError(`${retailer.label} does not support ${CH_LABEL[channel].toLowerCase()} handoff.`); return; }
    void run(async () => {
      const r = await prepareHandoff({ periodId, retailerKey, channel, storePlaceId: storePlaceId || null });
      setPrepared({ choice, session: r.session, handoff: r.handoff });
    }, "Could not prepare retailer handoff. Try again.");
  };

  return <Sheet title="Retailer handoff" subtitle="Review matched and uncovered items before opening a retailer." onClose={onClose}
    footer={<div className="flex flex-wrap gap-2">
      <Button variant="primary" size="md" className="flex-1" disabled={busy || !supported} onClick={prepare}>
        {busy ? "Checking items…" : h ? "Re-check basket" : "Prepare handoff"}</Button>
      {h?.channelSupported && h.handoffUrl && <a href={h.handoffUrl} target="_blank" rel="noopener noreferrer"
        className={buttonClasses({ variant: "secondary", size: "md", className: "flex-1 no-underline" })}>
        <span className="btn-label"><span>Open {h.retailerLabel}</span><ExternalLink size={16} aria-hidden="true" /></span></a>}</div>}>
    <div className="flex flex-col gap-3"><Notice tone="info" title="Not an order or checkout">{HANDOFF_NON_ORDER_WARNING}</Notice>
      {error && asked === choice && <Notice tone="error" title={error} />}
      <div className="flex flex-col gap-1.5"><span className="text-overline uppercase text-muted">Retailer</span>
        <ChipGroup label="Retailer" options={RETAILER_CATALOG.map((e) => ({ value: e.key, label: e.label }))}
          selected={(k) => retailerKey === k} onPick={setRetailerKey} /></div>
      <div className="flex flex-col gap-1.5"><span className="text-overline uppercase text-muted">Channel</span>
        <ChipGroup label="Fulfillment channel" selected={(c) => channel === c}
          options={HANDOFF_CHANNELS.map((c) => ({ value: c, label: CH_LABEL[c], disabled: !retailer.supportedChannels.includes(c) }))}
          onPick={(c) => { setChannel(c); setError(null); }} />
        {!supported && <Notice tone="attention" title={`${retailer.label} does not support ${CH_LABEL[channel].toLowerCase()} handoff.`}>
          Choose {retailer.supportedChannels.map((c) => CH_LABEL[c].toLowerCase()).join(" or ")} to prepare this basket.</Notice>}</div>
      {stores.length > 0 && <div className="flex flex-col gap-1.5">
        <label htmlFor="handoff-store-select" className="text-overline uppercase text-muted">Store scope</label>
        <select id="handoff-store-select" value={storePlaceId}
          onChange={(e) => setStorePlaceId(e.target.value)}
          className="well min-h-11 rounded-2xl px-3 text-caption text-charcoal"><option value="">All open items</option>
          {stores.map((s) => <option key={s.placeId} value={s.placeId}>{s.name}</option>)}</select></div>}
      {h && <div className="flex flex-col gap-3 border-t border-hairline pt-2" aria-live="polite">
        <div className="flex flex-wrap items-center gap-2"><Tag tone="sage">{h.matchedCount} matched</Tag>
          <Tag tone="neutral">{h.uncoveredCount} uncovered</Tag><Tag tone="neutral">No order placed</Tag></div>
        {!h.channelSupported && <Notice tone="attention" title="Channel not supported">{h.availabilityNotice}</Notice>}
        <p className="m-0 text-tiny text-muted">{h.availabilityNotice}</p>
        {h.matched.length > 0 && <CardFrame as="section" size="sm" level="inset" title="Matched items" titleAs="h3">
          <ul className="m-0 mt-1.5 flex list-none flex-col gap-1 p-0 text-caption text-charcoal">{h.matched.map((i) => (
            <li key={i.lineId} className="flex items-baseline justify-between gap-2"><span className="min-w-0 break-words">{i.name}</span>
              <span className="numeral shrink-0 text-tiny text-muted">
                {i.buyGrams} g{i.packs && i.packageGrams ? ` (${i.packs} × ${i.packageGrams} g)` : ""}</span></li>))}</ul></CardFrame>}
        {h.uncovered.length > 0 && <CardFrame as="section" size="sm" tone="recess" title="Uncovered items" titleAs="h3">
          <ul className="m-0 mt-1.5 flex list-none flex-col divide-y divide-hairline p-0 text-caption text-charcoal">{h.uncovered.map((i) => (
            <li key={i.lineId} className="py-1.5"><p className="m-0 font-medium">{i.name}</p>
              <p className="m-0 text-tiny text-muted">{i.reason}</p></li>))}</ul></CardFrame>}</div>}</div>
  </Sheet>;
}
