/** Server audio transcription with Gemini primary, optional backup, and attested OpenRouter last-resort fallback. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { classifyFailure, generateStructured, ProviderHttpError } from "@/lib/ai/adapter";
import { assertGeminiAttested, openRouterAttested } from "@/lib/ai/attestation";
import { isPermissionDeniedFailure, worthAnotherModel } from "@/lib/ai/failures";
import { transcribePayload } from "@/lib/ai/gemini-payloads";
import { LANES } from "@/lib/ai/lanes";
import { captureVoiceOpenRouterModel } from "@/lib/ai/models";
import { generateOpenRouter } from "@/lib/ai/openrouter";
import { transcribeOpenRouterPayload } from "@/lib/ai/openrouter-payloads";
import { providerFallbackWorthTrying } from "@/lib/ai/provider-fallback";
import { openRouterConfigured } from "@/lib/ai/provider-env";
import { validateAudio } from "@/lib/media/validate";
import { HttpError } from "@/lib/server/auth";
import { fetchOwnedObject as fetchOwnedObjectImpl } from "@/lib/server/media";

export { TRANSCRIBE_PROMPT } from "@/lib/ai/prompts";
export const TRANSCRIBE_PURPOSE = "coach-transcribe" as const;
export const TRANSCRIBE_CALL_MS = 7_500;
const TRANSCRIBE_BACKUP_MIN_MS = 6_000, TRANSCRIBE_OPENROUTER_MIN_MS = 4_000, MAX_OUTPUT_TOKENS = 1_024;
const transcriptSchema = z.object({ text: z.string() });
const MEDIA_PATH = /^media\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|m4a|aac|mp3|wav)$/;
export const transcribeRequestSchema = z.object({ path: z.string().max(512).regex(MEDIA_PATH) }).strip();
export type TranscribeRequest = z.infer<typeof transcribeRequestSchema>;
export type TranscribeResponse = { text: string; ms: number };
export type TranscribeDeps = {
  fetchOwnedObject?: typeof fetchOwnedObjectImpl; generate?: typeof generateStructured; generateOpenRouter?: typeof generateOpenRouter;
};

export const openRouterTranscribeReady = (): boolean => openRouterConfigured() && openRouterAttested();

export async function transcribeAudio(
  admin: SupabaseClient, userId: string, req: TranscribeRequest, deps: TranscribeDeps = {},
): Promise<TranscribeResponse> {
  assertGeminiAttested();
  const object = await (deps.fetchOwnedObject ?? fetchOwnedObjectImpl)(admin, userId, req.path);
  const checked = validateAudio(object.bytes, object.mimeType);
  if (!checked.ok) {
    throw new HttpError(checked.kind === "duration" ? 422 : 415,
      checked.kind === "duration" ? "too_long" : "unsupported_media", checked.reason);
  }
  const started = Date.now(), leftMs = () => TRANSCRIBE_CALL_MS - (Date.now() - started);
  const done = (out: z.infer<typeof transcriptSchema>): TranscribeResponse => ({ text: out.text.trim(), ms: Date.now() - started });
  const tryOpenRouter = async (err: unknown) => {
    const left = leftMs();
    if (!openRouterTranscribeReady() || left < TRANSCRIBE_OPENROUTER_MIN_MS
      || !(isPermissionDeniedFailure(err) || providerFallbackWorthTrying(err))) return null;
    return (deps.generateOpenRouter ?? generateOpenRouter)({
      payload: transcribeOpenRouterPayload({ bytes: object.bytes, mimeType: object.mimeType }),
      userId, admin, modelId: captureVoiceOpenRouterModel(), schema: transcriptSchema,
      maxOutputTokens: MAX_OUTPUT_TOKENS, timeoutMs: left, attemptTimeoutMs: left, abandonOnCapacity: true,
    });
  };
  try {
    const generate = deps.generate ?? generateStructured;
    const base = { payload: transcribePayload({ bytes: object.bytes, mimeType: object.mimeType }), userId, admin,
      schema: transcriptSchema, maxOutputTokens: MAX_OUTPUT_TOKENS, abandonOnCapacity: true };
    try { return done(await generate({ ...base, timeoutMs: TRANSCRIBE_CALL_MS, attemptTimeoutMs: TRANSCRIBE_CALL_MS })); } catch (e) {
      const left = leftMs(), backup = LANES.capture.fallback;
      // Skip same-key Gemini backup when OpenRouter is ready so it receives the remaining window.
      const backupWorthIt = !openRouterTranscribeReady() && !isPermissionDeniedFailure(e)
        && providerFallbackWorthTrying(e) && (!(e instanceof ProviderHttpError) || worthAnotherModel(e));
      if (backupWorthIt && backup && left >= TRANSCRIBE_BACKUP_MIN_MS) {
        try { return done(await generate({ ...base, route: { provider: "google", modelId: backup }, timeoutMs: left, attemptTimeoutMs: left })); }
        catch (e2) { const fb = await tryOpenRouter(e2); if (fb) return done(fb); throw e2; }
      }
      const fb = await tryOpenRouter(e); if (fb) return done(fb);
      throw e;
    }
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw classifyFailure(e) === "timeout"
      ? new HttpError(503, "timeout", "Transcribing did not answer in time.")
      : new HttpError(503, "provider", "Transcribing is unavailable right now.");
  }
}
