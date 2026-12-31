/** Provenance-tagged OpenRouter payload builders; each checks OPENROUTER_ATTESTED first. */
import { assertOpenRouterAttested } from "@/lib/ai/attestation";
import type { PurposeOf } from "@/lib/ai/call-registry";
import { deepFreeze } from "@/lib/ai/freeze";
import type { MediaCaptureInput, TextCaptureInput } from "@/lib/ai/gemini-payloads";
import { DOCUMENT_PROMPT, documentTextBlock } from "@/lib/ai/document";
import { inspirePhotoPrompt } from "@/lib/ai/inspire";
import { RECEIPT_PROMPT } from "@/lib/ai/receipt";
import { MAX_DOCUMENT_TEXT, sniffBytes } from "@/lib/plan/document-files";
import { PROMPTS, TRANSCRIBE_PROMPT, userPayload } from "@/lib/ai/prompts";
import { ONBOARDING_EXTRACT_SYSTEM, onboardingExtractUserText } from "@/lib/ai/onboarding-extract-prompt";
import { ACCEPTED_AUDIO_TYPES } from "@/lib/media/validate";

declare const OPENROUTER_BRAND: unique symbol;
export type OpenRouterPurpose = PurposeOf<"openrouter">;
export type OpenRouterPayload<P extends OpenRouterPurpose = OpenRouterPurpose> = {
  readonly [OPENROUTER_BRAND]: P; readonly purpose: P; readonly text: string;
  readonly imageDataUrl?: string; readonly fileDataUrl?: string; readonly audioDataUrl?: string;
};
const provenance = new WeakMap<object, OpenRouterPurpose>();
const dataUrl = (mime: string, bytes: Uint8Array) => `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
function openrouter<P extends OpenRouterPurpose>(
  purpose: P, text: string, imageDataUrl?: string, fileDataUrl?: string, audioDataUrl?: string,
): OpenRouterPayload<P> {
  const payload = deepFreeze({
    purpose, text,
    ...(imageDataUrl ? { imageDataUrl } : {}),
    ...(fileDataUrl ? { fileDataUrl } : {}),
    ...(audioDataUrl ? { audioDataUrl } : {}),
  });
  provenance.set(payload, purpose);
  return payload as unknown as OpenRouterPayload<P>;
}
export const openRouterProvenance = (value: unknown): OpenRouterPurpose | null =>
  typeof value === "object" && value !== null ? provenance.get(value) ?? null : null;
export const coachOpenRouterPayload = (transcript: readonly string[]): OpenRouterPayload<"coach-openrouter"> => {
  assertOpenRouterAttested();
  return openrouter("coach-openrouter", transcript.join("\n\n"));
};

export function inspirePhotoPayload(
  media: { bytes: Uint8Array; mimeType: string }, read: Parameters<typeof inspirePhotoPrompt>[0] = {},
): OpenRouterPayload<"photoToIdeas"> {
  assertOpenRouterAttested();
  if (!/^image\/(jpeg|png)$/.test(media.mimeType)) throw new Error("refused: photoToIdeas takes a JPEG or PNG");
  return openrouter("photoToIdeas", inspirePhotoPrompt(read), dataUrl(media.mimeType, media.bytes));
}
/** The prompt is fixed, and nothing of the account goes with the photo. */
export function receiptPayload(media: { bytes: Uint8Array; mimeType: string }): OpenRouterPayload<"receiptToPrices"> {
  assertOpenRouterAttested();
  if (!/^image\/(jpeg|png)$/.test(media.mimeType)) throw new Error("refused: receiptToPrices takes a JPEG or PNG");
  return openrouter("receiptToPrices", RECEIPT_PROMPT, dataUrl(media.mimeType, media.bytes));
}
export type DocumentPayloadInput =
  | { kind: "image"; bytes: Uint8Array } | { kind: "pdf"; bytes: Uint8Array } | { kind: "text"; text: string };

export function documentPlanPayload(doc: DocumentPayloadInput): OpenRouterPayload<"documentToPlan"> {
  assertOpenRouterAttested();
  if (doc.kind === "text") {
    const text = doc.text.slice(0, MAX_DOCUMENT_TEXT);
    if (!text.trim()) throw new Error("refused: documentToPlan takes non-empty text");
    return openrouter("documentToPlan", `${DOCUMENT_PROMPT}\n\n${documentTextBlock(text)}`);
  }
  const sniffed = sniffBytes(doc.bytes);
  if (doc.kind === "pdf") {
    if (sniffed !== "application/pdf") throw new Error("refused: documentToPlan takes a PDF here");
    return openrouter("documentToPlan", DOCUMENT_PROMPT, undefined, dataUrl("application/pdf", doc.bytes));
  }
  if (sniffed !== "image/jpeg" && sniffed !== "image/png") {
    throw new Error("refused: documentToPlan takes a JPEG or PNG photo");
  }
  return openrouter("documentToPlan", DOCUMENT_PROMPT, dataUrl(sniffed, doc.bytes));
}
/** Caller must run safety guard and redact demographics before invoking. */
export const onboardingExtractOpenRouterPayload = (text: string): OpenRouterPayload<"onboarding-extract-openrouter"> => {
  assertOpenRouterAttested();
  return openrouter("onboarding-extract-openrouter", `${ONBOARDING_EXTRACT_SYSTEM}\n\n${onboardingExtractUserText(text)}`);
};
export type CaptureOpenRouterPurpose =
  | "textToItems-openrouter" | "photoToItems-openrouter" | "labelToNutrients-openrouter" | "voiceToItems-openrouter";
export const CAPTURE_TWIN = {
  "textToItems-openrouter": "textToItems",
  "photoToItems-openrouter": "photoToItems",
  "labelToNutrients-openrouter": "labelToNutrients",
  "voiceToItems-openrouter": "voiceToItems",
} as const satisfies Record<CaptureOpenRouterPurpose, string>;
export function openRouterCapturePurpose(purpose: string): CaptureOpenRouterPurpose | null {
  const hit = Object.entries(CAPTURE_TWIN).find(([, twin]) => twin === purpose);
  return hit ? hit[0] as CaptureOpenRouterPurpose : null;
}
type CaptureMedia = { bytes: Uint8Array; mimeType: string };

export function captureOpenRouterPayload(
  purpose: "textToItems-openrouter", input: TextCaptureInput, media?: undefined,
): OpenRouterPayload<"textToItems-openrouter">;
export function captureOpenRouterPayload<P extends "photoToItems-openrouter" | "labelToNutrients-openrouter" | "voiceToItems-openrouter">(
  purpose: P, input: MediaCaptureInput, media: CaptureMedia,
): OpenRouterPayload<P>;
export function captureOpenRouterPayload(
  purpose: CaptureOpenRouterPurpose, input: TextCaptureInput | MediaCaptureInput, media?: CaptureMedia,
): OpenRouterPayload<CaptureOpenRouterPurpose>;
export function captureOpenRouterPayload(
  purpose: CaptureOpenRouterPurpose, input: TextCaptureInput | MediaCaptureInput, media?: CaptureMedia,
): OpenRouterPayload<CaptureOpenRouterPurpose> {
  assertOpenRouterAttested();
  const twin = Object.hasOwn(CAPTURE_TWIN, purpose) ? CAPTURE_TWIN[purpose] : undefined;
  if (!twin) throw new Error(`refused: '${String(purpose)}' is not an OpenRouter capture purpose`);
  const isAudio = twin === "voiceToItems";
  if (twin === "textToItems") {
    if (media) throw new Error(`refused: captureOpenRouterPayload('${purpose}') takes no media`);
  } else if (!media) {
    throw new Error(`refused: captureOpenRouterPayload('${purpose}') requires media`);
  } else if (isAudio && !ACCEPTED_AUDIO_TYPES.includes(media.mimeType)) {
    throw new Error(`refused: ${purpose} takes ${ACCEPTED_AUDIO_TYPES.join(", ")}`);
  } else if (!isAudio && !/^image\/(jpeg|png)$/.test(media.mimeType)) {
    throw new Error(`refused: ${purpose} takes a JPEG or PNG`);
  }
  const text = twin === "textToItems" ? (input as TextCaptureInput).text : undefined;
  const prompt = [PROMPTS[twin].system, userPayload({ text, slot: input.slot, localDate: input.localDate })].join("\n\n");
  const url = media ? dataUrl(media.mimeType, media.bytes) : undefined;
  return isAudio ? openrouter(purpose, prompt, undefined, undefined, url) : openrouter(purpose, prompt, url);
}

export function transcribeOpenRouterPayload(media: CaptureMedia): OpenRouterPayload<"coach-transcribe-openrouter"> {
  assertOpenRouterAttested();
  if (!ACCEPTED_AUDIO_TYPES.includes(media.mimeType)) {
    throw new Error(`refused: coach-transcribe-openrouter takes ${ACCEPTED_AUDIO_TYPES.join(", ")}`);
  }
  return openrouter("coach-transcribe-openrouter", TRANSCRIBE_PROMPT, undefined, undefined, dataUrl(media.mimeType, media.bytes));
}
