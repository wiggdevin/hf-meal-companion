"use client";
import { useEffect, useRef, useState } from "react";
import BarcodeScanSheet from "@/components/BarcodeScanSheet";
import CatalogSearch from "@/components/CatalogSearch";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import { captureInstant, type CaptureInstant } from "@/components/coach/attachments/context";
import { barcodeAttachment } from "@/components/coach/attachments/photo-barcode";
import type { AttachmentSendOptions } from "@/components/coach/attachments/useAttachmentTurn";
import type { CoachAttachment } from "@/lib/coach/attachments";
import type { BarcodeMatch, BarcodeResponse } from "@/lib/barcode/client";
import { loadStore } from "@/lib/store";
const ROW: React.CSSProperties = {
  minHeight: 44, background: "var(--grad-card)",
  boxShadow: "0 0 0 1px rgb(var(--ink-rgb) / 0.08), 0 2px 3px -1px rgba(0,0,0,0.12)",
};
const META = "text-tiny font-normal text-muted";
export const SCAN_REFUSED_COPY = "The coach is still answering. Try again in a moment.";
export default function ScanAttachmentSheet({
  open, onClose, onAttachment, onSearchManually, now = () => new Date(), initialChoice = null, captured,
}: {
  open: boolean; initialChoice?: BarcodeResponse | null; onClose: () => void;
  onAttachment: (a: CoachAttachment, text: string, opts?: AttachmentSendOptions) => void | Promise<boolean>;
  onSearchManually?: (description: string) => void; now?: () => Date; captured?: CaptureInstant;
}) {
  const [choice, setChoice] = useState<BarcodeResponse | null>(initialChoice);
  const [searching, setSearching] = useState(false), [sending, setSending] = useState(false);
  const [refused, setRefused] = useState(false), [wasOpen, setWasOpen] = useState(open);
  const claimed = useRef(false);
  useEffect(() => { if (open) claimed.current = false; }, [open]);
  if (open !== wasOpen) { setWasOpen(open); if (open) { setSending(false); setRefused(false); } }
  if (!open) return null;
  const dismiss = () => { setSending(false); setChoice(null); onClose(); };
  async function send(response: BarcodeResponse, match: BarcodeMatch): Promise<boolean> {
    if (claimed.current) return true;
    claimed.current = true; setSending(true); setRefused(false);
    let closed = false;
    const close = () => { if (!closed) { closed = true; dismiss(); } };
    const sent = await onAttachment(barcodeAttachment(response, match, captured ?? captureInstant(now())),
      `Scanned ${match.description}`, { onDispatched: close });
    if (sent === false && !closed) { claimed.current = false; setSending(false); setRefused(true); return false; }
    close(); return true;
  }
  if (choice?.status === "not_found" && searching) {
    return <Sheet title="Search foods" subtitle="Find what is on the pack." onClose={() => setSearching(false)}>
      <CatalogSearch mine={loadStore().foods} autoFocus onPick={(row) => {
        onSearchManually?.(row.description); setSearching(false); dismiss();
      }} />
    </Sheet>;
  }
  if (choice?.status === "not_found") {
    return <Sheet title="Not in the database" subtitle="Search for it by what is on the pack." onClose={dismiss}>
      <div className="flex flex-col gap-3">
        <p className={`m-0 ${META}`}>We do not know this barcode yet.</p>
        <Button variant="secondary" block onClick={() => setSearching(true)}>Search manually</Button>
      </div>
    </Sheet>;
  }
  if (choice?.status === "ambiguous") {
    return <Sheet title="Which one?" subtitle="This barcode matches more than one product." onClose={dismiss}>
      <div className="flex flex-col gap-2" aria-busy={sending}>
        {choice.matches.map((m) => <button key={m.revisionId} type="button" disabled={sending}
          className="tap flex w-full flex-col justify-center rounded-2xl px-3.5 py-3 text-left disabled:opacity-40"
          style={ROW} onClick={() => void send(choice, m)}>
          <span className="text-caption font-normal text-charcoal">{m.description}</span>
          {m.brand && <span className={META}>{m.brand}</span>}
        </button>)}
        {(sending || refused) && <p role="status" className={`m-0 px-1.5 ${META}`}>
          {sending ? "Sending…" : SCAN_REFUSED_COPY}</p>}
      </div>
    </Sheet>;
  }
  return <BarcodeScanSheet onClose={onClose} refusedCopy={SCAN_REFUSED_COPY} onResolved={(r) => {
    if (r.status === "resolved") return send(r, r.match);
    setChoice(r); return true;
  }} />;
}
