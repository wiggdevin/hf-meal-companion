"use client";
/** Validates, encodes and posts picked documents (image/PDF/text) to /api/plan/document. */
import type { AccountHandle } from "@/lib/device/account";
import { noteRulesAnswer } from "@/lib/foods/rules-epoch";
import { checkDocumentFile, MAX_DOCUMENT_PAGES, MAX_DOCUMENT_TEXT, pdfPageCount, sniffBytes, TOO_MANY_PAGES } from "@/lib/plan/document-files";
import { documentResultSchema, type DocumentRequest, type DocumentResult } from "@/lib/plan/document-types";
import { clampTargetKcal, InspireError, postPlanJson, uploadPlanPhoto } from "@/lib/plan/inspire-client";
import type { SlotId } from "@/lib/types";

type DocumentContext = { localDate: string; slot: SlotId; slotTime: string; targetKcal?: number };

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function bodyFor(h: AccountHandle, file: File, ctx: DocumentContext): Promise<DocumentRequest> {
  const checked = checkDocumentFile(file);
  if (!checked.ok) throw new InspireError(checked.message);
  const targetKcal = clampTargetKcal(ctx.targetKcal);
  const base = { localDate: ctx.localDate, slot: ctx.slot, slotTime: ctx.slotTime, ...(targetKcal ? { targetKcal } : {}) };
  if (checked.kind === "image") return { kind: "image", mediaPath: (await uploadPlanPhoto(h, file)).mediaPath, ...base };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (checked.kind === "pdf") {
    if (sniffBytes(bytes) !== "application/pdf") throw new InspireError("That file isn’t a readable PDF.");
    const pages = pdfPageCount(bytes);
    if (pages !== null && pages > MAX_DOCUMENT_PAGES) throw new InspireError(TOO_MANY_PAGES);
    return { kind: "pdf", data: toBase64(bytes), ...base };
  }
  const text = new TextDecoder().decode(bytes).replace(/\u0000/g, "").trim();
  if (!text) throw new InspireError("That file has no text in it.");
  return { kind: "text", text: text.slice(0, MAX_DOCUMENT_TEXT), ...base };
}

export async function readPlanDocument(h: AccountHandle, file: File, ctx: DocumentContext): Promise<DocumentResult> {
  const { res, json } = await postPlanJson(h, "/api/plan/document", await bodyFor(h, file, ctx), "coach");
  if (!res.ok) {
    const message = (json as { message?: unknown } | null)?.message;
    throw new InspireError(typeof message === "string" ? message : "Couldn’t read that file. Try again.");
  }
  // Note rules from the raw response before schema drops invalid rule stamps.
  noteRulesAnswer((json as { match?: { rules?: unknown } } | null)?.match?.rules, h.userId);
  const parsed = documentResultSchema.safeParse(json);
  if (!parsed.success) throw new InspireError("Couldn’t read that file. Try again.");
  return parsed.data as DocumentResult;
}
