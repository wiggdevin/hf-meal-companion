"use client";
import { captureInstant, type CaptureInstant } from "@/components/coach/attachments/context";
import type { BarcodeMatch, BarcodeResponse } from "@/lib/barcode/client";
import { resolveScan } from "@/lib/barcode/resolve-scan";
import { readBarcodeFromStill } from "@/lib/barcode/still";
import type { CoachAttachment } from "@/lib/coach/attachments";
import { currentAccountOrNull } from "@/lib/device/account";
export const barcodeAttachment = (r: BarcodeResponse, m: BarcodeMatch, cap: CaptureInstant = captureInstant()): CoachAttachment => ({
  kind: "barcode", v: 1, gtin14: r.gtin14, foodRefId: m.foodRefId, revisionId: String(m.revisionId),
  localDate: cap.moment.localDate, slot: cap.moment.slot, scannedAt: cap.at.toISOString(), tz: cap.moment.tz,
});
export type PhotoBarcode =
  | { kind: "product"; attachment: CoachAttachment; text: string }
  | { kind: "choose"; response: Extract<BarcodeResponse, { status: "ambiguous" }>; captured: CaptureInstant }
  | { kind: "photo" } | { kind: "gone" };
export type PhotoBarcodeDeps = {
  read?: typeof readBarcodeFromStill; resolve?: typeof resolveScan;
  account?: typeof currentAccountOrNull; now?: () => Date; captured?: CaptureInstant;
};
export async function barcodeInPhoto(file: Blob, deps: PhotoBarcodeDeps = {}): Promise<PhotoBarcode> {
  const captured = deps.captured ?? captureInstant((deps.now ?? (() => new Date()))());
  const gtin = await (deps.read ?? readBarcodeFromStill)(file);
  const h = gtin ? (deps.account ?? currentAccountOrNull)() : null;
  if (!gtin || !h) return { kind: "photo" };
  let out: Awaited<ReturnType<typeof resolveScan>>;
  try { out = await (deps.resolve ?? resolveScan)(h, gtin, undefined, undefined); } catch { return { kind: "photo" }; }
  if (out.kind === "gone") return { kind: "gone" };
  if (out.kind !== "resolved") return { kind: "photo" };
  const r = out.response;
  if (r.status === "resolved") {
    return { kind: "product", text: `Scanned ${r.match.description}`, attachment: barcodeAttachment(r, r.match, captured) };
  }
  return r.status === "ambiguous" ? { kind: "choose", response: r, captured } : { kind: "photo" };
}
