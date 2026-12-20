/** Plan sheet photo/link intake: photos via `photoToIdeas` (Gemini fallback), links via deterministic JSON-LD parse. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateStructured, SchemaRejection } from "@/lib/ai/adapter";
import { AttestationRefused } from "@/lib/ai/attestation";
import { inspirePhotoGeminiPayload } from "@/lib/ai/gemini-payloads";
import { INSPIRE_MAX_OUTPUT_TOKENS, inspirePhotoSchema, type InspirePhotoOutput } from "@/lib/ai/inspire";
import { LANES } from "@/lib/ai/lanes";
import { recordImageBytes } from "@/lib/ai/media-telemetry";
import { planPhotoModel } from "@/lib/ai/models";
import { generateOpenRouter } from "@/lib/ai/openrouter";
import { inspirePhotoPayload } from "@/lib/ai/openrouter-payloads";
import { openRouterConfigured } from "@/lib/ai/provider-env";
import { providerFallbackWorthTrying } from "@/lib/ai/provider-fallback";
import { cleanIngredients, dishTitle, type InspireRequest, type InspireResult } from "@/lib/plan/inspire-types";
import { cleanPlate } from "@/lib/plan/photo-result";
import { parseRecipePage } from "@/lib/plan/recipe-jsonld";
import { BY_APP, byModel } from "@/lib/provenance";
import { HttpError } from "@/lib/server/auth";
import type { fetchOwnedObject } from "@/lib/server/media";
import { screenMenuPicks, type MenuProfile, type MenuSearch } from "@/lib/server/plan-menu";
import { MAX_PHOTO_BYTES, readStrippedPhoto, throwModelError, withFallback } from "@/lib/server/plan-shopping-shared";
import { fetchRecipePage } from "@/lib/server/recipe-url";

const PHOTO_BUDGET_MS = 20_000;
const PHOTO_PRIMARY_MS = 8_000;
const UNAVAILABLE = "Photo ideas aren’t available right now.";
export const MAX_INSPIRE_PHOTO_BYTES = MAX_PHOTO_BYTES;
export type InspireDeps = {
  fetchObject?: typeof fetchOwnedObject; generate?: typeof generateOpenRouter; generateGemini?: typeof generateStructured;
  fetchPage?: typeof fetchRecipePage; readPolicy?: (admin: SupabaseClient, userId: string) => Promise<MenuProfile>;
  searchFoods?: MenuSearch;
};
export async function inspire(admin: SupabaseClient, client: SupabaseClient, userId: string,
  req: InspireRequest, deps: InspireDeps = {}): Promise<InspireResult> {
  if (req.kind === "url") return { ...parseRecipePage(await (deps.fetchPage ?? fetchRecipePage)(req.url)), provenance: BY_APP };
  const { bytes: stripped, mimeType } = await readStrippedPhoto(admin, userId, req.mediaPath, "That photo is too large. Try taking it again.", deps.fetchObject);
  if (!deps.generate && !openRouterConfigured()) throw new HttpError(503, "provider_unavailable", UNAVAILABLE);
  let model: InspirePhotoOutput;
  try {
    model = await withFallback(PHOTO_BUDGET_MS,
      () => {
        recordImageBytes("photoToIdeas", stripped);
        return (deps.generate ?? generateOpenRouter)({
          payload: inspirePhotoPayload({ bytes: stripped, mimeType }, { as: req.as, targetKcal: req.targetKcal }),
          userId, admin, schema: inspirePhotoSchema, modelId: planPhotoModel(),
          maxOutputTokens: INSPIRE_MAX_OUTPUT_TOKENS, timeoutMs: PHOTO_PRIMARY_MS, attemptTimeoutMs: PHOTO_PRIMARY_MS, abandonOnCapacity: true,
        });
      },
      (left) => {
        recordImageBytes("photoToIdeas-gemini", stripped);
        return (deps.generateGemini ?? generateStructured)({
          payload: inspirePhotoGeminiPayload({ bytes: stripped, mimeType }, { as: req.as, targetKcal: req.targetKcal }),
          userId, admin, schema: inspirePhotoSchema, route: { provider: "google", modelId: LANES.plan.fallback },
          maxOutputTokens: INSPIRE_MAX_OUTPUT_TOKENS, timeoutMs: left, attemptTimeoutMs: left,
        });
      },
      providerFallbackWorthTrying);
  } catch (e) {
    throwModelError(e, e instanceof AttestationRefused, e instanceof SchemaRejection, {
      unavailable: UNAVAILABLE, schema: "I couldn’t read that photo. Try another one.",
      fallback: "I couldn’t read that photo right now. Try again.", log: "plan inspire photo failed",
    });
  }
  return { ...await photoResult(admin, client, userId, req, model, deps), provenance: byModel("photoToIdeas") };
}
async function photoResult(admin: SupabaseClient, client: SupabaseClient, userId: string,
  req: Extract<InspireRequest, { kind: "photo" }>, out: InspirePhotoOutput, deps: InspireDeps): Promise<InspireResult> {
  const kind = req.as === "plate" || req.as === "menu" ? req.as
    : req.as === "ingredients" && (out.kind === "plate" || out.kind === "menu") ? "ingredients" : out.kind;
  const base = { title: dishTitle(out.title ?? out.plate?.title), ingredients: cleanIngredients(
    out.ingredients.length ? out.ingredients : (out.plate?.items.map((i) => i.name) ?? [])) };
  if (kind === "plate") {
    const plate = cleanPlate(out.plate);
    return plate ? { kind, ...base, plate } : { kind: "unknown", ...base };
  }
  // Drop unscreened food names: only rule-screened menu picks leave the server.
  if (kind === "menu") return { kind, ...base, ingredients: [], menu: (await screenMenuPicks(admin, client, userId, out.menu, req, deps)) ?? [] };
  return { kind, ...base };
}
