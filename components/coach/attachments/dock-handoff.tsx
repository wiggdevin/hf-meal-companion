"use client";
import { useEffect, useRef, useState } from "react";
import { useIsPresent } from "motion/react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import { captureInstant, type CaptureInstant } from "@/components/coach/attachments/context";
import { barcodeInPhoto, type PhotoBarcode } from "@/components/coach/attachments/photo-barcode";
import ScanAttachmentSheet from "@/components/coach/attachments/ScanAttachmentSheet";
import { COACH_DOCK_ATTACH_EVENT, takeDockIntent, type CaptureMethod, type DockIntent } from "@/components/coach/attachments/dock-intent";
import { signAndUpload } from "@/lib/capture-client";
import { keepPhotoCopy } from "@/lib/capture/photo-copy";
import type { CoachAttachment } from "@/lib/coach/attachments";
import { currentAccountOrNull } from "@/lib/device/account";
import { resizeImage } from "@/lib/media/resize";
export { clearDockIntent, COACH_DOCK_ATTACH_EVENT, deliverDockIntent, queueDockIntent, type CaptureMethod, type DockIntent } from "@/components/coach/attachments/dock-intent";
const SENT: Record<CaptureMethod, string> = { photo: "Sent a photo", label: "Sent a nutrition label" };
export function useDockIntents(handle: (intent: DockIntent) => void, ready: boolean): void {
  const latest = useRef(handle), present = useIsPresent();
  useEffect(() => { latest.current = handle; }, [handle]);
  useEffect(() => {
    if (!present) return;
    const receive = (e: Event) => {
      const d = (e as CustomEvent<DockIntent & { received?: boolean }>).detail;
      if (d && typeof d === "object" && "kind" in d) { d.received = true; latest.current({ kind: d.kind, file: d.file }); }
    };
    window.addEventListener(COACH_DOCK_ATTACH_EVENT, receive);
    return () => window.removeEventListener(COACH_DOCK_ATTACH_EVENT, receive);
  }, [present]);
  useEffect(() => {
    const intent = ready && present ? takeDockIntent() : null;
    if (intent) latest.current(intent);
  }, [ready, present]);
}
type UploadState = { busy: boolean; message: string | null; retry?: { intent: DockIntent; captured: CaptureInstant } };
export function DockIntentReceiver({ ready, onAttachment, scanEnabled = false, readBarcode = barcodeInPhoto }: {
  ready: boolean; onAttachment: (a: CoachAttachment, text: string) => void | Promise<boolean>;
  scanEnabled?: boolean; readBarcode?: (file: Blob, deps?: { captured?: CaptureInstant }) => Promise<PhotoBarcode>;
}) {
  const [status, setStatus] = useState<UploadState | null>(null);
  const [choice, setChoice] = useState<Extract<PhotoBarcode, { kind: "choose" }> | null>(null);
  async function upload(intent: DockIntent, captured: CaptureInstant) {
    const { at, moment } = captured, account = currentAccountOrNull();
    setStatus({ busy: true, message: null });
    try {
      const up = await signAndUpload("image", await resizeImage(intent.file), fetch);
      if (up.kind === "failed") { setStatus({ busy: false, message: up.outcome.message, retry: { intent, captured } }); return; }
      onAttachment({ kind: "capture", v: 1, method: intent.kind, mediaPath: up.path, localDate: moment.localDate,
        slot: moment.slot, pickedAt: at.toISOString(), tz: moment.tz }, SENT[intent.kind]);
      if (intent.kind === "photo" && account) void keepPhotoCopy(account, up.path, intent.file);
      setStatus(null);
    } catch { setStatus({ busy: false, message: "That photo would not open. Try again.", retry: { intent, captured } }); }
  }
  useDockIntents((intent) => {
    const captured = captureInstant();
    void (async () => {
      if (scanEnabled && intent.kind === "photo") {
        setStatus({ busy: true, message: "Looking for a barcode…" });
        const found = await readBarcode(intent.file, { captured });
        if (found.kind !== "photo") setStatus(null);
        if (found.kind === "gone") return;
        if (found.kind === "product") { void onAttachment(found.attachment, found.text); return; }
        if (found.kind === "choose") { setChoice(found); return; }
      }
      await upload(intent, captured);
    })();
  }, ready);
  return <>
    {status && <Sheet title="Photo" subtitle="A plate, a menu, a label or a barcode." onClose={() => setStatus(null)}>
      <div className="flex flex-col gap-3">
        <p role="status" className="m-0 text-caption font-normal text-graphite">
          {status.busy ? status.message ?? "Uploading photo…" : status.message}</p>
        {!status.busy && status.retry && <Button variant="secondary" block
          onClick={() => void upload(status.retry!.intent, status.retry!.captured)}>Try again</Button>}
      </div>
    </Sheet>}
    {choice && <ScanAttachmentSheet key={choice.response.gtin14} open initialChoice={choice.response}
      captured={choice.captured} onClose={() => setChoice(null)} onAttachment={onAttachment} />}
  </>;
}
export function DockScanReceiver(props: {
  open: boolean; onClose: () => void; onAttachment: (a: CoachAttachment, text: string) => void | Promise<boolean>;
  onSearchManually?: (description: string) => void; now?: () => Date;
}) { return <ScanAttachmentSheet {...props} />; }
