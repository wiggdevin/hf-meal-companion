import { z } from "zod";
import type { SlotId } from "@/lib/coach/types";

const ATTACHMENT_SLOT_IDS = ["coffee", "pouches-pre", "post-refuel", "meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6", "hot-chocolate"] as const satisfies readonly SlotId[];
const shared = { v: z.literal(1), localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD"), slot: z.enum(ATTACHMENT_SLOT_IDS).optional(), tz: z.string().min(1).max(64).optional() };
export const barcodeAttachmentSchema = z.object({
  ...shared, kind: z.literal("barcode"), gtin14: z.string().regex(/^\d{14}$/, "must be a GTIN-14"),
  foodRefId: z.uuid(), revisionId: z.string().regex(/^\d+$/, "must be a catalog revision id"), scannedAt: z.iso.datetime({ offset: true }),
});
export const captureAttachmentSchema = z.object({
  ...shared, kind: z.literal("capture"), method: z.enum(["photo", "label"]),
  mediaPath: z.string().regex(/^media\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|jpeg|png)$/i, "must be media/<uid>/<uuid>.<ext>"),
  pickedAt: z.iso.datetime({ offset: true }).optional(),
});
export const coachAttachmentSchema = z.discriminatedUnion("kind", [barcodeAttachmentSchema, captureAttachmentSchema]);
export type BarcodeAttachment = z.infer<typeof barcodeAttachmentSchema>;
export type CaptureAttachment = z.infer<typeof captureAttachmentSchema>;
export type CoachAttachment = z.infer<typeof coachAttachmentSchema>;
