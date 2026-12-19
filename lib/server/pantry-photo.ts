/** Pantry from a photo: draft-only OpenRouter `photoToIdeas` (never Gemini fallback), then confirm-first writes. */
import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AttestationRefused } from "@/lib/ai/attestation";
import { SchemaRejection } from "@/lib/ai/call";
import { INSPIRE_MAX_OUTPUT_TOKENS, inspirePhotoSchema, type InspirePhotoOutput } from "@/lib/ai/inspire";
import { recordImageBytes } from "@/lib/ai/media-telemetry";
import { planPhotoModel } from "@/lib/ai/models";
import { generateOpenRouter } from "@/lib/ai/openrouter";
import { inspirePhotoPayload } from "@/lib/ai/openrouter-payloads";
import { openRouterConfigured } from "@/lib/ai/provider-env";
import { cleanIngredients } from "@/lib/plan/inspire-types";
import { HttpError } from "@/lib/server/auth";
import type { fetchOwnedObject as fetchOwnedObjectImpl } from "@/lib/server/media";
import { MAX_PHOTO_BYTES, readStrippedPhoto, throwModelError } from "@/lib/server/plan-shopping-shared";
import { putPantry } from "@/lib/shopping/repository";
import type { IngredientIdentity, PantryItem } from "@/lib/shopping/types";

export const MAX_PANTRY_PHOTO_BYTES = MAX_PHOTO_BYTES;
const PHOTO_TIMEOUT_MS = 8_000;
const UNAVAILABLE = "Try again later.";
export type PantryPhotoDraft = { items: string[] };
export type PantryPhotoDeps = { fetchObject?: typeof fetchOwnedObjectImpl; generate?: typeof generateOpenRouter };
export type ConfirmedPantryPhotoItem = { name: string; grams: number | null };
export type FailedPantryPhotoItem = { name: string; status: number; code: string; message: string };
export type ConfirmPantryPhotoResult = { written: PantryItem[]; failed: FailedPantryPhotoItem[] };

/** Strips metadata, asks `photoToIdeas` (no Gemini fallback), and returns only `kind: "ingredients"` names. */
export async function draftPantryPhoto(
  admin: SupabaseClient, userId: string, mediaPath: string, deps: PantryPhotoDeps = {},
): Promise<PantryPhotoDraft> {
  const { bytes: stripped, mimeType } = await readStrippedPhoto(admin, userId, mediaPath, "That photo is too large. Try taking it again.", deps.fetchObject);
  if (!deps.generate && !openRouterConfigured()) throw new HttpError(503, "provider_unavailable", UNAVAILABLE);
  let model: InspirePhotoOutput;
  try {
    recordImageBytes("pantryPhoto", stripped);
    model = await (deps.generate ?? generateOpenRouter)({
      payload: inspirePhotoPayload({ bytes: stripped, mimeType }, { as: "ingredients" }), userId, admin, schema: inspirePhotoSchema,
      modelId: planPhotoModel(), maxOutputTokens: INSPIRE_MAX_OUTPUT_TOKENS, timeoutMs: PHOTO_TIMEOUT_MS, attemptTimeoutMs: PHOTO_TIMEOUT_MS,
    });
  } catch (e) {
    // Boundary invariant: never fall back to Gemini (would leave ZDR routing).
    throwModelError(e, e instanceof AttestationRefused, e instanceof SchemaRejection, {
      unavailable: UNAVAILABLE, schema: "I couldn’t read that photo. Try another one.", fallback: UNAVAILABLE, log: "pantry photo failed",
    });
  }
  return { items: model.kind === "ingredients" ? cleanIngredients(model.ingredients) : [] };
}
const photoIdentity = (name: string): IngredientIdentity => ({
  foodRefId: null, foodDbId: null, catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: name.trim().toLowerCase().slice(0, 120),
});
/** Deterministic UUID v4 derived from batch requestId + index so `shopping_pantry.request_id` stays uuid-typed and retry-idempotent. */
function itemRequestId(requestId: string, index: number): string {
  const hex = createHash("sha256").update(`${requestId}:${index}`).digest("hex").slice(0, 32);
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16) + hex.slice(17, 20);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}-${hex.slice(20, 32)}`;
}
/** Writes each confirmed item (`source: "photo"`), collecting per-item failures so partial writes remain visible. */
export async function confirmPantryPhoto(
  client: SupabaseClient, userId: string, items: readonly ConfirmedPantryPhotoItem[], requestId: string,
): Promise<ConfirmPantryPhotoResult> {
  const written: PantryItem[] = [];
  const failed: FailedPantryPhotoItem[] = [];
  for (const [index, item] of items.entries()) {
    try {
      written.push(await putPantry(client, userId, { name: item.name, identity: photoIdentity(item.name), confirmedGrams: item.grams }, null, itemRequestId(requestId, index), "photo"));
    } catch (e) {
      if (e instanceof HttpError) failed.push({ name: item.name, status: e.status, code: e.code, message: e.message });
      else {
        console.error("pantry photo confirm: unexpected write failure", { name: item.name, error: e });
        failed.push({ name: item.name, status: 500, code: "internal", message: "Could not save this item. Try again." });
      }
    }
  }
  return { written, failed };
}
