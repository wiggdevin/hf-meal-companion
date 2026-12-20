import "server-only";
// Bounded onboarding extraction: safety + allowlist + demographic redaction before I/O; budget charged per attempt/retry.
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertPinnedSdk, classifyFailure, generateStructured, isCapacityFailure, ProviderHttpError, SchemaRejection } from "@/lib/ai/adapter";
import { openRouterAttested } from "@/lib/ai/attestation";
import { isCallerCancellation } from "@/lib/ai/failures";
import { onboardingExtractPayload } from "@/lib/ai/gemini-payloads";
import { onboardingExtractOpenRouterModel } from "@/lib/ai/models";
import { ONBOARDING_EXTRACT_MAX_OUTPUT_TOKENS } from "@/lib/ai/onboarding-extract-prompt";
import { generateOpenRouter } from "@/lib/ai/openrouter";
import { onboardingExtractOpenRouterPayload } from "@/lib/ai/openrouter-payloads";
import { openRouterConfigured } from "@/lib/ai/provider-env";
import { onboardingMayReachModel } from "@/lib/coach/onboarding-allowlist";
import { ONBOARDING_MAX_MODEL_CALLS, ONBOARDING_SESSION_WINDOW_SECONDS } from "@/lib/coach/onboarding-call-budget";
import { redactAgeAndSex, sanitizeDietFlags } from "@/lib/coach/onboarding-fast-path";
import { onboardingSafetyCheck, type OnboardingSafetyVerdict } from "@/lib/coach/onboarding-safety";
import { onboardingModelFactsProviderSchema, onboardingModelFactsSchema, type OnboardingFacts } from "@/lib/coach/ui-blocks";
import { HttpError } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";

type Outcome =
  | { status: "blocked"; reason: Extract<OnboardingSafetyVerdict, { blocked: true }>["reason"] }
  | { status: "not_sent" | "budget_exceeded" | "failed" }
  | { status: "ok"; facts: OnboardingFacts; provider: "openrouter" | "google" };
type Ctx = { userId: string; admin: SupabaseClient; callsUsedThisSession: number };
type Deps = { generateStructured?: typeof generateStructured; generateOpenRouter?: typeof generateOpenRouter };

const TIMEOUT_MS = 8_000;
const boundedError = (e: unknown) => e instanceof Error
  ? { name: e.name, message: e.message.slice(0, 500) }
  : { name: "UnknownError", message: "non-Error rejection" };

// Only provider outages/capacity fall back to Gemini; schema, refusal, and spend-cap errors propagate.
export function worthGeminiFallback(e: unknown): boolean {
  if (isCallerCancellation(e) || e instanceof HttpError || e instanceof SchemaRejection) return false;
  if (e instanceof ProviderHttpError || classifyFailure(e) === "timeout") return true;
  if (e instanceof TypeError && e.message === "fetch failed") return true;
  return e instanceof Error && !e.message.startsWith("refused:") && isCapacityFailure(e);
}

async function claimSlot(userId: string): Promise<boolean> {
  try {
    await enforceRateLimit(`onboarding-extract:budget:${userId}`, ONBOARDING_MAX_MODEL_CALLS, ONBOARDING_SESSION_WINDOW_SECONDS);
    return true;
  } catch (e) {
    if (e instanceof HttpError) return false;
    throw e;
  }
}

// Defense in depth: strip any demographic tokens echoed into free-text dietFlags and drop orphan confidence.
function sanitizeModelFacts(facts: OnboardingFacts): OnboardingFacts {
  if (facts.dietFlags === undefined) return facts;
  const dietFlags = sanitizeDietFlags(facts.dietFlags);
  if (dietFlags !== undefined) return { ...facts, dietFlags };
  const { dietFlags: _f, ...rest } = facts;
  const { dietFlags: _c, ...confidence } = facts.confidence;
  return { ...rest, confidence };
}

export async function runOnboardingExtraction(text: string, now: Date, ctx: Ctx, deps: Deps = {}): Promise<Outcome> {
  void now; // Retained for caller compatibility after age/birth-year left model scope.
  const safety = onboardingSafetyCheck(text);
  if (safety.blocked) return { status: "blocked", reason: safety.reason };
  if (!onboardingMayReachModel(text)) return { status: "not_sent" };
  const redacted = redactAgeAndSex(text);
  let budgetSpent = false;
  const beforeRetry = async () => (await claimSlot(ctx.userId)) || ((budgetSpent = true), false);
  const common = {
    userId: ctx.userId, admin: ctx.admin, schema: onboardingModelFactsSchema,
    maxOutputTokens: ONBOARDING_EXTRACT_MAX_OUTPUT_TOKENS, beforeRetry, timeoutMs: TIMEOUT_MS, abandonOnCapacity: true,
  };
  try {
    if (openRouterConfigured() && openRouterAttested()) {
      if (!await claimSlot(ctx.userId)) return { status: "budget_exceeded" };
      try {
        const facts = await (deps.generateOpenRouter ?? generateOpenRouter)({
          ...common, payload: onboardingExtractOpenRouterPayload(redacted),
          modelId: onboardingExtractOpenRouterModel(), attemptTimeoutMs: TIMEOUT_MS,
        });
        return { status: "ok", facts: sanitizeModelFacts(facts), provider: "openrouter" };
      } catch (e) {
        if (!worthGeminiFallback(e)) throw e;
        console.warn("onboarding extraction fell back to gemini", { error: boundedError(e) });
      }
    }
    if (!await claimSlot(ctx.userId)) return { status: "budget_exceeded" };
    assertPinnedSdk();
    const facts = await (deps.generateStructured ?? generateStructured)({
      ...common, payload: onboardingExtractPayload(redacted), providerSchema: onboardingModelFactsProviderSchema,
    });
    return { status: "ok", facts: sanitizeModelFacts(facts), provider: "google" };
  } catch (e) {
    console.error("onboarding extraction failed", { error: boundedError(e) });
    return budgetSpent ? { status: "budget_exceeded" } : { status: "failed" };
  }
}
