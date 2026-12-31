import { createHash } from "node:crypto";
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FOOD_DB, type DbFood } from "@/lib/food-db";
import { baseFoodName } from "@/lib/foods/base-name";
import { uuidV5 } from "@/lib/foods/uuid5";
import { inAvoidFamily } from "@/lib/foods/world/admission";
import { sameRulesToken } from "@/lib/foods/world/freshness";
import { ownPlateEvidence } from "@/lib/foods/world/plate-evidence";
import { checkPlateRules, type PlateFoodEvidence } from "@/lib/policy/plate-rules";
import { HttpError } from "@/lib/server/auth";
import { rankSwapCandidates } from "@/lib/server/recipe-swaps";
import { readRulesToken } from "@/lib/server/rules-clock";
import type { AdultSocialContext } from "@/lib/server/social-auth";
import { MAX_RECIPE_INGREDIENT_GRAMS, loadViewerAdmission, markRecipeSaved, mustData, persistVerifiedRecipeDraft, readPublishedPostWithCreator,
  recordFeedEventNonFatal, resolveAdmittedIngredient, resolveUniverseLookups, round2, scaleMacros,
  validPer100gMacros, type RecipeIngredientInput, type ResolvedRecipeItem, type SocialPostDbRow, type UniverseItemLookup,
  type ValidPer100g, type ViewerAdmission } from "@/lib/server/social-store";
import { computeBeforeMacros, formatAdaptedRecipeName, type AdaptIngredientPreview, type AdaptIngredientReasonCode,
  type AdaptMacros, type AdaptPreviewResponse, type AdaptReplacement, type AdaptSaveRequest,
  type AdaptSaveResponse } from "@/lib/social/adapt-types";
import { servingsOf } from "@/lib/social/recipe";

const SOCIAL_RECIPE_ADAPT_NAMESPACE = "5f4e8c92-3b61-4d7a-9e21-8c1a6d4b7f03";
const MAX_ADAPT_REPLACEMENTS = 3;
const MIN_INGREDIENTS_TO_OMIT = 2;
const UNKNOWN_PLATE: PlateFoodEvidence = { meat: "unknown", dairy: "unknown" };

function lookupReferenceDbFood(name: string): DbFood | null {
  const norm = name.trim().toLowerCase();
  if (!norm) return null;
  const exact = FOOD_DB.find((f) => f.name.trim().toLowerCase() === norm || f.sr.trim().toLowerCase() === norm);
  if (exact) return exact;
  const baseNorm = baseFoodName(name).trim().toLowerCase();
  return baseNorm ? (FOOD_DB.find((f) => baseFoodName(f.name).trim().toLowerCase() === baseNorm) ?? null) : null;
}

type EvaluatedIngredient = {
  seq: number; name: string; grams: number | null; status: "pass" | "blocked";
  reasonCode: AdaptIngredientReasonCode | null; reason: string | null;
  per100g: ValidPer100g | null; nutrition: AdaptMacros | null;
  foodRefId: string | null; catalogRevisionId: number | null; universeId: string | null;
  plate: PlateFoodEvidence; graphKey: string | null; identity: string | null;
};

function evaluateIngredientForViewer(seq: number, raw: RecipeIngredientInput, admission: ViewerAdmission): EvaluatedIngredient {
  const name = typeof raw?.name === "string" ? raw.name.trim() : "";
  const grams = typeof raw?.grams === "number" && Number.isFinite(raw.grams) && raw.grams > 0 && raw.grams <= MAX_RECIPE_INGREDIENT_GRAMS
    ? round2(raw.grams) : null;
  const refDb = name ? lookupReferenceDbFood(name) : null;
  const refPer100 = refDb ? validPer100gMacros(refDb.per100g) : null;
  const refPlate = refDb ? ownPlateEvidence(refDb.name) : UNKNOWN_PLATE;
  const blocked = (reasonCode: AdaptIngredientReasonCode, reason: string, useRef = true): EvaluatedIngredient => ({
    seq, name: name || "Unnamed ingredient", grams, status: "blocked", reasonCode, reason,
    per100g: useRef ? refPer100 : null, nutrition: useRef && refPer100 && grams !== null ? scaleMacros(refPer100, grams) : null,
    foodRefId: null, catalogRevisionId: null, universeId: null, plate: refPlate, graphKey: refDb?.id ?? null, identity: refDb ? `universe:${refDb.id}` : null,
  });

  if (!name) return blocked("unverified", "This ingredient is missing a name.", false);
  if (grams === null) return blocked("missing_grams", `${name} has no gram amount.`, false);
  const match = resolveAdmittedIngredient(name, admission);
  if (!match.ok) {
    const useRef = match.code === "missing_nutrition" ? false : match.code === "unverified" ? refDb !== null : true;
    const msg = match.code === "avoid" ? `${name} is on your Avoid list.`
      : match.code === "missing_nutrition" ? `${name} has unknown nutrition under your rules.`
      : `${match.reason}.`;
    return blocked(match.code, msg, useRef);
  }
  const swapFood = match.foodRefId ? admission.swapRefFoods.get(match.foodRefId) : undefined;
  return {
    seq, name, grams, status: "pass", reasonCode: null, reason: null,
    per100g: match.per100g, nutrition: scaleMacros(match.per100g, grams),
    foodRefId: match.foodRefId, catalogRevisionId: match.catalogRevisionId, universeId: match.universeId,
    plate: swapFood?.plate ?? ownPlateEvidence(match.name),
    graphKey: match.dbId ?? swapFood?.graphKey ?? refDb?.id ?? null,
    identity: match.universeId ?? swapFood?.identity ?? `ref:${match.foodRefId}`,
  };
}

function readRecipeFromPost(post: SocialPostDbRow): { title: string; ingredients: RecipeIngredientInput[]; steps: string[]; servings: number; recipeKey: string } {
  const payload = post.recipe_payload;
  const title = payload?.title?.trim() ?? "";
  if (!payload || !title) throw new HttpError(400, "no_recipe_payload", "This post does not contain a recipe to adapt.");
  if (!Array.isArray(payload.ingredients) || !payload.ingredients.length) throw new HttpError(422, "recipe_unverified", "This meal has no ingredients to adapt yet.");
  const steps = Array.isArray(payload.steps) ? payload.steps.filter((s): s is string => typeof s === "string").map((s) => s.trim()).filter(Boolean) : [];
  const servings = servingsOf(payload);
  const recipeKey = createHash("sha256").update(JSON.stringify([title, servings, payload.ingredients.map((i) => [i.name, i.grams ?? null])])).digest("hex").slice(0, 32);
  return { title, ingredients: payload.ingredients, steps, servings, recipeKey };
}

export async function previewAdaptRecipe(
  admin: SupabaseClient,
  client: SupabaseClient,
  ctx: AdultSocialContext & { publicProfileId: string },
  postId: string,
): Promise<AdaptPreviewResponse> {
  const { post, creator } = await readPublishedPostWithCreator(admin, postId, ctx.publicProfileId);
  const { title, ingredients, steps, servings, recipeKey } = readRecipeFromPost(post);
  const admission = await loadViewerAdmission(client, ctx.userId, { buildSwapPool: true });
  const token = admission.token!;
  const evaluated = ingredients.map((ing, idx) => evaluateIngredientForViewer(idx, ing, admission));
  const passingPlates = evaluated.filter((item) => item.status === "pass").map((item) => item.plate);
  const swapFactById = new Map(admission.swapFacts.map((f) => [f.refId, f]));
  const inRecipe = new Set(evaluated.map((item) => baseFoodName(item.name)));
  const newFoods = admission.swapFacts.filter((f) => !f.name || !inRecipe.has(baseFoodName(f.name)));

  const previewIngredients: AdaptIngredientPreview[] = evaluated.map((item) => {
    let replacements: AdaptReplacement[] = [];
    if (item.status === "blocked" && item.grams !== null && item.per100g !== null) {
      replacements = rankSwapCandidates({
        own: { protein: item.per100g.protein / 100, carbs: item.per100g.carbs / 100, fat: item.per100g.fat / 100 },
        lineRefId: item.foodRefId, lineFood: { identity: item.identity, graphKey: item.graphKey, plate: item.plate },
        others: passingPlates, facts: newFoods, refFoods: admission.swapRefFoods, flags: admission.flags, token, limit: MAX_ADAPT_REPLACEMENTS,
      }).flatMap((cand): AdaptReplacement[] => {
        const per100 = validPer100gMacros(swapFactById.get(cand.foodRefId)?.nutrition ?? {
          protein: cand.perGram.protein * 100, carbs: cand.perGram.carbs * 100, fat: cand.perGram.fat * 100, kcal: cand.perGram.kcal * 100,
        });
        return per100 ? [{ foodRefId: cand.foodRefId, foodDbId: admission.swapRefFoods.get(cand.foodRefId)?.graphKey ?? null, name: cand.name, grams: item.grams!, nutrition: scaleMacros(per100, item.grams!) }] : [];
      });
    }
    return { seq: item.seq, name: item.name, foodDbId: item.graphKey, foodRefId: item.foodRefId, grams: item.grams, status: item.status, reasonCode: item.reasonCode, reason: item.reason, nutrition: item.nutrition, replacements };
  });

  return {
    postId: post.id, title, servings, creator: { handle: creator.handle, displayName: creator.displayName }, steps,
    rulesToken: { rulesVersion: token.rulesVersion, evidenceVersion: token.evidenceVersion },
    before: computeBeforeMacros(previewIngredients, servings), ingredients: previewIngredients, minIngredientsToOmit: MIN_INGREDIENTS_TO_OMIT, recipeKey,
  };
}

export async function saveAdaptedRecipe(
  admin: SupabaseClient,
  client: SupabaseClient,
  ctx: AdultSocialContext & { publicProfileId: string },
  postId: string,
  input: AdaptSaveRequest,
): Promise<AdaptSaveResponse> {
  const { post, creator } = await readPublishedPostWithCreator(admin, postId, ctx.publicProfileId);
  const { title, ingredients, servings, recipeKey } = readRecipeFromPost(post);
  const admission = await loadViewerAdmission(client, ctx.userId, { buildSwapPool: true });
  const token = admission.token!;
  const recipeId = await uuidV5(SOCIAL_RECIPE_ADAPT_NAMESPACE, `${ctx.userId}:${post.id}:${input.requestId}`);
  // The save itself moves the rules clock, so a repeated request may carry the older token.
  const repeated = Boolean(await mustData(admin.from("recipes").select("id").eq("id", recipeId).eq("user_id", ctx.userId).maybeSingle(),
    "Could not check your saved recipes."));
  const rulesChanged = () => new HttpError(409, "rules_changed", "Your food rules changed since you opened this meal. Check again before saving.");
  if (!repeated && !sameRulesToken(input.rulesToken, token)) throw rulesChanged();
  if (!repeated && input.recipeKey !== undefined && input.recipeKey !== recipeKey) {
    throw new HttpError(409, "recipe_changed", `@${creator.handle} changed this recipe since you opened it. Check it again before saving.`);
  }

  const choiceBySeq = new Map(input.choices.map((c) => [c.seq, c]));
  for (const seq of choiceBySeq.keys()) if (seq < 0 || seq >= ingredients.length) throw new HttpError(400, "invalid_choice", "Unknown ingredient in adaptation choices.");

  const swapFactById = new Map(admission.swapFacts.map((f) => [f.refId, f]));
  const resolvedItems: ResolvedRecipeItem[] = [];
  const universeLookups: UniverseItemLookup[] = [];
  const finalPlates: PlateFoodEvidence[] = [];
  let totalProtein = 0; let totalCarbs = 0; let totalFat = 0; let totalKcal = 0; let omittedCount = 0;

  const pushSelection = (seq: number, name: string, grams: number, per100: ValidPer100g, plate: PlateFoodEvidence, target: { universeId?: string | null; foodRefId?: string | null; catalogRevisionId?: number | null }) => {
    const s = grams / 100 / servings;
    totalProtein += per100.protein * s; totalCarbs += per100.carbs * s; totalFat += per100.fat * s; totalKcal += per100.kcal * s;
    finalPlates.push(plate);
    if (target.universeId) universeLookups.push({ seq, grams, universeId: target.universeId, name });
    else if (target.foodRefId) resolvedItems.push({ seq, grams, foodRefId: target.foodRefId, catalogRevisionId: target.catalogRevisionId ?? null });
  };

  for (let idx = 0; idx < ingredients.length; idx += 1) {
    const choice = choiceBySeq.get(idx) ?? { seq: idx, action: "keep" as const };
    const ev = evaluateIngredientForViewer(idx, ingredients[idx], admission);
    if (choice.action === "omit") { omittedCount += 1; continue; }
    if (choice.action === "replace") {
      if (ev.grams === null) throw new HttpError(422, "recipe_unverified", `${ev.name} has no gram amount, so it cannot be replaced.`);
      const fact = swapFactById.get(choice.foodRefId);
      if (!fact?.name) throw new HttpError(422, "recipe_policy_blocked", "A chosen replacement does not fit your current food rules.");
      if (inAvoidFamily([fact.name, baseFoodName(fact.name)], admission.families)) throw new HttpError(422, "recipe_policy_blocked", `${fact.name} is on your Avoid list, so this meal was not saved.`);
      const per100 = validPer100gMacros(fact.nutrition as { protein: number; carbs: number; fat: number; kcal?: number | null } | null);
      if (!per100) throw new HttpError(422, "recipe_unverified", `${fact.name} is missing nutrition data.`);
      pushSelection(idx, fact.name, ev.grams, per100, admission.swapRefFoods.get(fact.refId)?.plate ?? UNKNOWN_PLATE,
        fact.refId.startsWith("universe:") ? { universeId: fact.refId } : { foodRefId: fact.refId, catalogRevisionId: fact.catalogRevisionId });
      continue;
    }
    if (ev.status !== "pass" || ev.grams === null || !ev.per100g) {
      throw new HttpError(422, ev.reasonCode === "avoid" || ev.reasonCode === "policy" ? "recipe_policy_blocked" : "recipe_unverified", ev.reason ?? `${ev.name} does not fit your current food rules.`);
    }
    pushSelection(idx, ev.name, ev.grams, ev.per100g, ev.plate, { universeId: ev.universeId, foodRefId: ev.foodRefId, catalogRevisionId: ev.catalogRevisionId });
  }

  const finalCount = resolvedItems.length + universeLookups.length;
  if (!finalCount) throw new HttpError(422, "too_few_ingredients", "Keep at least 2 ingredients to save.");
  if (omittedCount > 0 && finalCount < MIN_INGREDIENTS_TO_OMIT) throw new HttpError(422, "too_few_ingredients", "A recipe needs at least 2 ingredients when you leave one out.");
  if (!checkPlateRules(admission.flags, finalPlates).ok) throw new HttpError(422, "recipe_policy_blocked", "These ingredients cannot be combined under your food rules.");
  // Last check before the save writes: the first use of a food adds a reference, and that moves the clock by itself.
  if (!sameRulesToken(await readRulesToken(client, ctx.userId).catch(() => null), token)) throw rulesChanged();
  await resolveUniverseLookups(admin, ctx.userId, universeLookups, resolvedItems, " right now.");
  resolvedItems.sort((a, b) => a.seq - b.seq);
  const renumbered = resolvedItems.map((item, idx) => ({ ...item, seq: idx }));

  const saved = await persistVerifiedRecipeDraft(admin, {
    client, userId: ctx.userId, recipeId, name: formatAdaptedRecipeName(title, creator.handle), items: renumbered, servings,
    totalGrams: round2(renumbered.reduce((sum, item) => sum + item.grams, 0)),
    displayNutrition: { kcal: round2(totalKcal), proteinG: round2(totalProtein), carbsG: round2(totalCarbs), fatG: round2(totalFat) },
    checkItemsMatch: true,
  });
  if (saved.outcome === "conflict") {
    throw new HttpError(409, "request_id_conflict", saved.reason === "deleted"
      ? "That request was already used for a removed recipe."
      : "That request was already used for a different set of changes.");
  }
  if (saved.outcome === "unavailable") throw new HttpError(503, "recipe_adapt_failed", saved.message);
  // Also for a repeated request: the first one may have saved the recipe without marking the post.
  await markRecipeSaved(admin, ctx.publicProfileId, post.id);
  if (saved.outcome === "created") await recordFeedEventNonFatal(admin, ctx.publicProfileId, post.id, "save_recipe");
  return {
    ok: true, idempotent: saved.outcome === "existing",
    recipe: {
      recipeId: saved.recipeId, revisionId: saved.revisionId, name: saved.name, ingredientCount: saved.ingredientCount,
      adapted: true, attribution: { postId: post.id, handle: creator.handle, displayName: creator.displayName }, nutrition: saved.nutrition,
    },
  };
}
