/** Provenance-tagged Gemini payload builders; each checks attestation before serialising. */
import type { Part } from "@google/genai";
import { assertGeminiAttested } from "@/lib/ai/attestation";
import { deepFreeze } from "@/lib/ai/freeze";
import { DOCUMENT_PROMPT, documentTextBlock } from "@/lib/ai/document";
import { inspirePhotoPrompt } from "@/lib/ai/inspire";
import { ONBOARDING_EXTRACT_SYSTEM, onboardingExtractUserText } from "@/lib/ai/onboarding-extract-prompt";
import { SOCIAL_TEXT_MODERATION_SYSTEM, SOCIAL_VISION_MODERATION_SYSTEM, socialTextModerationUserText,
  socialVisionModerationUserText } from "@/lib/ai/social-moderation-prompt";
import type { GeminiPayload, GeminiPurpose, Media } from "@/lib/ai/payloads";
import type { DocumentPayloadInput } from "@/lib/ai/openrouter-payloads";
import { PROMPTS, TRANSCRIBE_PROMPT, userPayload } from "@/lib/ai/prompts";
import type { CapturePurpose } from "@/lib/ai/schemas";
import { MAX_DOCUMENT_TEXT, sniffBytes } from "@/lib/plan/document-files";
import type { ModerationTextKind } from "@/lib/social/types";

const provenance = new WeakMap<object, GeminiPurpose>();
function gemini<P extends GeminiPurpose>(purpose: P, parts: readonly Part[], media?: Media): GeminiPayload<P> {
  // Defensive copy in closure so callers cannot mutate media bytes post-build.
  const stored = media ? new Uint8Array(media.bytes) : null;
  const payload = deepFreeze({
    purpose,
    parts: parts.map((p) => ({ ...(p.text === undefined ? {} : { text: String(p.text) }) })),
    ...(media && stored ? { media: { mimeType: String(media.mimeType), get bytes() { return new Uint8Array(stored); } } } : {}),
  });
  provenance.set(payload, purpose);
  return payload as unknown as GeminiPayload<P>;
}
export const geminiProvenance = (value: unknown): GeminiPurpose | null =>
  typeof value === "object" && value !== null ? provenance.get(value) ?? null : null;
export const coachTurnPayload = (transcript: readonly string[]): GeminiPayload<"coach"> => {
  assertGeminiAttested();
  return gemini("coach", [{ text: transcript.join("\n\n") }]);
};
export const weeklyReviewPayload = (prompt: string): GeminiPayload<"weeklyReview"> => {
  assertGeminiAttested();
  return gemini("weeklyReview", [{ text: prompt }]);
};
export const transcribePayload = (media: Media): GeminiPayload<"coach-transcribe"> => {
  assertGeminiAttested();
  return gemini("coach-transcribe", [{ text: TRANSCRIBE_PROMPT }], media);
};

export function inspirePhotoGeminiPayload(
  media: Media, read: Parameters<typeof inspirePhotoPrompt>[0] = {},
): GeminiPayload<"photoToIdeas-gemini"> {
  assertGeminiAttested();
  if (!/^image\/(jpeg|png)$/.test(media.mimeType)) throw new Error("refused: photoToIdeas takes a JPEG or PNG");
  return gemini("photoToIdeas-gemini", [{ text: inspirePhotoPrompt(read) }], media);
}

export function documentPlanGeminiPayload(doc: DocumentPayloadInput): GeminiPayload<"documentToPlan-gemini"> {
  assertGeminiAttested();
  if (doc.kind === "text") {
    const text = doc.text.slice(0, MAX_DOCUMENT_TEXT);
    if (!text.trim()) throw new Error("refused: documentToPlan takes non-empty text");
    return gemini("documentToPlan-gemini", [{ text: `${DOCUMENT_PROMPT}\n\n${documentTextBlock(text)}` }]);
  }
  const mimeType = sniffBytes(doc.bytes);
  if (doc.kind === "pdf" && mimeType !== "application/pdf") throw new Error("refused: documentToPlan takes a PDF here");
  if (doc.kind === "image" && mimeType !== "image/jpeg" && mimeType !== "image/png") {
    throw new Error("refused: documentToPlan takes a JPEG or PNG photo");
  }
  if (mimeType === null) throw new Error("refused: documentToPlan takes a supported file");
  return gemini("documentToPlan-gemini", [{ text: DOCUMENT_PROMPT }], { bytes: doc.bytes, mimeType });
}
export const LOOKUP_QUESTION_TEMPLATE =
  "Using web search, answer briefly and in plain prose about the following food, dish, brand or "
  + "restaurant item: what it commonly is, and any commonly reported allergens or dietary flags. "
  + "State a nutrition number only when a specific search result supports it; otherwise leave it "
  + "out. Do not guess, and do not address or describe any person.";
export const lookupPayload = (subject: string): GeminiPayload<"lookup"> => {
  assertGeminiAttested();
  return gemini("lookup", [{ text: LOOKUP_QUESTION_TEMPLATE }, { text: subject }]);
};
/** Caller must run safety guard and redact demographics before invoking. */
export const onboardingExtractPayload = (text: string): GeminiPayload<"onboarding-extract"> => {
  assertGeminiAttested();
  return gemini("onboarding-extract", [{ text: ONBOARDING_EXTRACT_SYSTEM }, { text: onboardingExtractUserText(text) }]);
};
const SOCIAL_TEXT_KINDS: readonly ModerationTextKind[] = ["post", "comment", "dm", "bio"];
export const MAX_MODERATION_TEXT = 8_000;
const MAX_MODERATION_TOPIC = 300;
const SUPPORTED_VISION_IMAGE = /^image\/(jpeg|jpg|png|webp|gif|heic|heif)$/i;
export type SocialTextModerationInput = { text: string; kind: ModerationTextKind; parentTopic?: string };
export type SocialVisionModerationInput = { caption?: string };

export function socialTextModerationPayload(input: SocialTextModerationInput): GeminiPayload<"social-text-moderation"> {
  assertGeminiAttested();
  if (!SOCIAL_TEXT_KINDS.includes(input.kind)) {
    throw new Error(`refused: social-text-moderation invalid kind '${String(input.kind)}'`);
  }
  const text = String(input.text ?? "").slice(0, MAX_MODERATION_TEXT);
  const rawTopic = typeof input.parentTopic === "string" ? input.parentTopic.trim() : "";
  return gemini("social-text-moderation", [
    { text: SOCIAL_TEXT_MODERATION_SYSTEM },
    { text: socialTextModerationUserText({ kind: input.kind, text, parentTopic: rawTopic ? rawTopic.slice(0, MAX_MODERATION_TOPIC) : undefined }) },
  ]);
}

export function socialVisionModerationPayload(input: SocialVisionModerationInput, media: Media): GeminiPayload<"social-vision-moderation"> {
  assertGeminiAttested();
  if (!media || !(media.bytes instanceof Uint8Array) || media.bytes.byteLength === 0) {
    throw new Error("refused: social-vision-moderation requires non-empty media");
  }
  if (!SUPPORTED_VISION_IMAGE.test(String(media.mimeType ?? "").trim())) {
    throw new Error("refused: social-vision-moderation requires a supported image MIME type");
  }
  const caption = typeof input.caption === "string" ? input.caption.trim().slice(0, MAX_MODERATION_TEXT) : "";
  return gemini("social-vision-moderation", [{ text: SOCIAL_VISION_MODERATION_SYSTEM }, { text: socialVisionModerationUserText(caption) }], media);
}
export type CaptureCommon = { slot?: string; localDate: string };
export type TextCaptureInput = CaptureCommon & { text: string };
export type MediaCaptureInput = CaptureCommon;
/** @deprecated kept only for older imports; use TextCaptureInput or MediaCaptureInput. */
export type CaptureText = TextCaptureInput | MediaCaptureInput;
type MediaCapturePurpose = Exclude<CapturePurpose, "textToItems"> & GeminiPurpose;
type IsUnion<T, U = T> = T extends U ? ([U] extends [T] ? false : true) : never;
type OnlyUnionPurpose<P> = IsUnion<P> extends true ? P : never;
export function capturePayload<P extends MediaCapturePurpose>(purpose: P, input: MediaCaptureInput, media: Media): GeminiPayload<P>;
export function capturePayload(purpose: "textToItems", input: TextCaptureInput, media?: undefined): GeminiPayload<"textToItems">;
export function capturePayload<P extends CapturePurpose & GeminiPurpose>(
  purpose: OnlyUnionPurpose<P>, input: TextCaptureInput | MediaCaptureInput, media: Media | undefined,
): GeminiPayload<P>;
export function capturePayload<P extends CapturePurpose & GeminiPurpose>(
  purpose: P, input: TextCaptureInput | MediaCaptureInput, media?: Media,
): GeminiPayload<P> {
  assertGeminiAttested();
  if (purpose === "textToItems") {
    if (media) throw new Error(`refused: capturePayload('${purpose}') takes no media`);
  } else if (!media) {
    throw new Error(`refused: capturePayload('${purpose}') requires media`);
  }
  const text = purpose === "textToItems" ? (input as TextCaptureInput).text : undefined;
  return gemini(purpose, [{ text: PROMPTS[purpose].system }, { text: userPayload({ text, slot: input.slot, localDate: input.localDate }) }], media);
}
