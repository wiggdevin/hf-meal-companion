/** Reads an uploaded meal plan, recipe, or menu via `documentToPlan` (Gemini fallback), routing each without saving. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateStructured, SchemaRejection } from "@/lib/ai/adapter";
import { AttestationRefused } from "@/lib/ai/attestation";
import { DOCUMENT_MAX_OUTPUT_TOKENS, documentReadSchema, type DocumentReadOutput } from "@/lib/ai/document";
import { documentPlanGeminiPayload } from "@/lib/ai/gemini-payloads";
import { LANES } from "@/lib/ai/lanes";
import { planDocumentModel } from "@/lib/ai/models";
import { generateOpenRouter } from "@/lib/ai/openrouter";
import { documentPlanPayload, type DocumentPayloadInput } from "@/lib/ai/openrouter-payloads";
import { openRouterConfigured } from "@/lib/ai/provider-env";
import { providerFallbackWorthTrying } from "@/lib/ai/provider-fallback";
import { cleanDays, cleanRecipeIngredients, matchMeal } from "@/lib/plan/document-clean";
import { MAX_DOCUMENT_PAGES, MAX_PDF_BYTES, pdfPageCount, sniffBytes, TOO_MANY_PAGES } from "@/lib/plan/document-files";
import { groundDocumentMeal, itemTotals, type DocumentGroundPorts } from "@/lib/plan/document-ground";
import type { DocumentRequest, DocumentResult } from "@/lib/plan/document-types";
import { cleanIngredients, dishTitle } from "@/lib/plan/inspire-types";
import { byModel } from "@/lib/provenance";
import { HttpError } from "@/lib/server/auth";
import type { fetchOwnedObject } from "@/lib/server/media";
import { defaultMenuSearch, readMenuProfile, screenMenuPicks, type MenuProfile } from "@/lib/server/plan-menu";
import { readStrippedPhoto, throwModelError, withFallback } from "@/lib/server/plan-shopping-shared";
import { stampFoods } from "@/lib/server/rules-stamp";

const DOCUMENT_BUDGET_MS = 40_000;
const DOCUMENT_PRIMARY_MS = 18_000;
const UNAVAILABLE = "Reading files isn’t available right now.";
export type DocumentDeps = {
  fetchObject?: typeof fetchOwnedObject; generate?: typeof generateOpenRouter; generateGemini?: typeof generateStructured;
  readPolicy?: (admin: SupabaseClient, userId: string) => Promise<MenuProfile>;
  searchFoods?: DocumentGroundPorts["searchFoods"]; evidence?: DocumentGroundPorts["evidence"];
};
async function source(admin: SupabaseClient, userId: string, req: DocumentRequest, deps: DocumentDeps): Promise<DocumentPayloadInput> {
  if (req.kind === "text") {
    if (!req.text.trim()) throw new HttpError(422, "empty_document", "That file has no text in it.");
    return { kind: "text", text: req.text };
  }
  if (req.kind === "image") {
    return { kind: "image", bytes: (await readStrippedPhoto(admin, userId, req.mediaPath, "That photo is too large. Try another one.", deps.fetchObject)).bytes };
  }
  const bytes = new Uint8Array(Buffer.from(req.data, "base64"));
  if (bytes.byteLength > MAX_PDF_BYTES) throw new HttpError(413, "too_large", "That PDF is over 3 MB.");
  if (sniffBytes(bytes) !== "application/pdf") throw new HttpError(415, "unsupported_media", "That isn’t a PDF.");
  const pages = pdfPageCount(bytes);
  if (pages !== null && pages > MAX_DOCUMENT_PAGES) throw new HttpError(413, "too_many_pages", TOO_MANY_PAGES);
  return { kind: "pdf", bytes };
}
export async function readDocument(admin: SupabaseClient, client: SupabaseClient, userId: string,
  req: DocumentRequest, deps: DocumentDeps = {}): Promise<DocumentResult> {
  const input = await source(admin, userId, req, deps);
  if (!deps.generate && !openRouterConfigured()) throw new HttpError(503, "provider_unavailable", UNAVAILABLE);
  let out: DocumentReadOutput;
  try {
    out = await withFallback(DOCUMENT_BUDGET_MS,
      () => (deps.generate ?? generateOpenRouter)({
        payload: documentPlanPayload(input), userId, admin, schema: documentReadSchema, modelId: planDocumentModel(),
        maxOutputTokens: DOCUMENT_MAX_OUTPUT_TOKENS, timeoutMs: DOCUMENT_PRIMARY_MS, attemptTimeoutMs: DOCUMENT_PRIMARY_MS - 2_000, abandonOnCapacity: true,
      }),
      (left) => (deps.generateGemini ?? generateStructured)({
        payload: documentPlanGeminiPayload(input), userId, admin, schema: documentReadSchema,
        route: { provider: "google", modelId: LANES.plan.fallback }, maxOutputTokens: DOCUMENT_MAX_OUTPUT_TOKENS, timeoutMs: left, attemptTimeoutMs: left,
      }),
      providerFallbackWorthTrying);
  } catch (e) {
    throwModelError(e, e instanceof AttestationRefused, e instanceof SchemaRejection, {
      unavailable: UNAVAILABLE, schema: "I couldn’t read that file. Try another one.",
      fallback: "I couldn’t read that file right now. Try again.", log: "plan document read failed",
    });
  }
  return { ...await route(admin, client, userId, req, out, deps), provenance: byModel("documentToPlan") };
}
async function route(admin: SupabaseClient, client: SupabaseClient, userId: string, req: DocumentRequest,
  out: DocumentReadOutput, deps: DocumentDeps): Promise<DocumentResult> {
  const title = dishTitle(out.title);
  if (out.kind === "meal_plan") {
    const days = cleanDays(out.days);
    if (days.length === 0) return { kind: "other" };
    const at = matchMeal(days, req);
    if (!at) return { kind: "meal_plan", title, days, match: null };
    const meal = days[at.day].meals[at.meal];
    const [profile, searchFoods] = await Promise.all([
      (deps.readPolicy ?? readMenuProfile)(admin, userId), deps.searchFoods ?? defaultMenuSearch(admin, client, req.localDate),
    ]);
    const { items, left } = await groundDocumentMeal(userId, meal, profile, { searchFoods, ...(deps.evidence ? { evidence: deps.evidence } : {}) });
    // Re-stamp after lookups so a newly resolved food cannot leave a stale verdict.
    return { kind: "meal_plan", title, days,
      match: { ...at, title: meal.name, items, left, totals: itemTotals(items), rules: items.length === 0 ? null : await stampFoods(client, userId, items) } };
  }
  if (out.kind === "recipe") {
    const ingredients = cleanIngredients(cleanRecipeIngredients(out.ingredients).map((food) => food.name));
    return ingredients.length || title ? { kind: "recipe", title, ingredients } : { kind: "other" };
  }
  if (out.kind === "menu") {
    const menu = await screenMenuPicks(admin, client, userId, out.menu, req, deps);
    return menu === null ? { kind: "other" } : { kind: "menu", title, ingredients: [], menu };
  }
  return { kind: "other" };
}
