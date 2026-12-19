/** Manual provider attestation gates for D1/D2 payloads (D0 food-only is exempt). */
import { isOpenRouterModelId } from "@/lib/ai/models";
import { HttpError } from "@/lib/server/auth";

export const ATTESTATION_REFUSED_CODE = "nous_unconfirmed";
export function geminiAttested(): boolean {
  return process.env.HEALTH_CONTEXT_PROVIDER === "gemini" && process.env.GEMINI_BILLING_ATTESTED === "1";
}
export class AttestationRefused extends HttpError {
  constructor() {
    super(503, ATTESTATION_REFUSED_CODE,
      "Your messages and photos cannot reach the model until the provider's data terms are recorded.");
  }
}

export function assertGeminiAttested(): void {
  if (!geminiAttested()) throw new AttestationRefused();
}
export function openRouterAttested(): boolean {
  return process.env.OPENROUTER_ATTESTED === "1";
}
export function assertOpenRouterAttested(): void {
  if (!openRouterAttested()) throw new AttestationRefused();
}
export function carriesHealthContext(profile: { conditions: string[]; notes: string | null }): boolean {
  return profile.conditions.length > 0 || (profile.notes ?? "").length > 0;
}
/** Checks OpenRouter attestation when `modelId` routes to OpenRouter, else Gemini attestation. */
export function healthContextRefused(
  profile: { conditions: string[]; notes: string | null }, modelId?: string,
): boolean {
  if (!carriesHealthContext(profile)) return false;
  return modelId !== undefined && isOpenRouterModelId(modelId) ? !openRouterAttested() : !geminiAttested();
}
