import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FOOD_DB, dbFood, type DbFood } from "@/lib/food-db";
import { baseFoodName } from "@/lib/foods/base-name";
import { uuidV5 } from "@/lib/foods/uuid5";
import { avoidFamilies, inAvoidFamily } from "@/lib/foods/world/admission";
import { parseRulesToken, sameRulesToken, type RulesToken } from "@/lib/foods/world/freshness";
import { ownPlateEvidence } from "@/lib/foods/world/plate-evidence";
import { evaluatePolicy } from "@/lib/policy/constraints";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { checkPlateRules, type PlateFoodEvidence } from "@/lib/policy/plate-rules";
import { reasonFragment } from "@/lib/policy/reason-words";
import { normalizePreferenceFlags } from "@/lib/profile/onboarding-state";
import { macroKcal } from "@/lib/scaling";
import { HttpError } from "@/lib/server/auth";
import { readAvoidList } from "@/lib/server/avoid-list";
import { candidateFoods, type AdmittedFact } from "@/lib/server/candidate-foods";
import { getRuleReviewStatus } from "@/lib/server/constraints";
import { fetchAllRows } from "@/lib/server/paged-read";
import { readPolicyProfile } from "@/lib/server/policy-profile";
import { rankSwapCandidates } from "@/lib/server/recipe-swaps";
import { readRulesToken } from "@/lib/server/rules-clock";
import type { AdultSocialContext } from "@/lib/server/social-auth";
import {
  readPublishedPostWithCreator,
  recordFeedEventNonFatal,
  type PublishedPostCreator,
  type RecipeIngredientInput,
  type SocialPostDbRow,
} from "@/lib/server/social-store";
import { readSwapFoods, type SwapFood } from "@/lib/server/swap-evidence";
import { universeFoodRefs } from "@/lib/server/universe-refs";
import {
  computeBeforeMacros,
  formatAdaptedRecipeName,
  type AdaptIngredientPreview,
  type AdaptIngredientReasonCode,
  type AdaptMacros,
  type AdaptPreviewResponse,
  type AdaptReplacement,
  type AdaptSaveRequest,
  type AdaptSaveResponse,
} from "@/lib/social/adapt-types";

const SOCIAL_RECIPE_ADAPT_NAMESPACE = "5f4e8c92-3b61-4d7a-9e21-8c1a6d4b7f03";
const MAX_RECIPE_INGREDIENT_GRAMS = 5000;
const MAX_ADAPT_REPLACEMENTS = 3;
const MIN_INGREDIENTS_TO_OMIT = 2;
const UNKNOWN_PLATE: PlateFoodEvidence = { meat: "unknown", dairy: "unknown" };

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

type ValidPer100g = { protein: number; carbs: number; fat: number; kcal: number };

function validPer100gMacros(
  nutrition: { protein: number; carbs: number; fat: number; kcal?: number | null } | null | undefined,
): ValidPer100g | null {
  if (!nutrition) return null;
  const { protein, carbs, fat, kcal } = nutrition;
  if (
    !Number.isFinite(protein) || protein < 0
    || !Number.isFinite(carbs) || carbs < 0
    || !Number.isFinite(fat) || fat < 0
  ) {
    return null;
  }
  const effectiveKcal = typeof kcal === "number" && Number.isFinite(kcal) && kcal >= 0
    ? kcal
    : macroKcal({ protein, carbs, fat });
  return { protein, carbs, fat, kcal: effectiveKcal };
}

function scaleMacros(per100: ValidPer100g, grams: number): AdaptMacros {
  const scale = grams / 100;
  return {
    kcal: round2(per100.kcal * scale),
    proteinG: round2(per100.protein * scale),
    carbsG: round2(per100.carbs * scale),
    fatG: round2(per100.fat * scale),
  };
}

function lookupReferenceDbFood(name: string): DbFood | null {
  const norm = name.trim().toLowerCase();
  if (!norm) return null;
  const exact = FOOD_DB.find(
    (food) => food.name.trim().toLowerCase() === norm || food.sr.trim().toLowerCase() === norm,
  );
  if (exact) return exact;
  const baseNorm = baseFoodName(name).trim().toLowerCase();
  if (!baseNorm) return null;
  const baseMatches = FOOD_DB.filter(
    (food) => baseFoodName(food.name).trim().toLowerCase() === baseNorm,
  );
  return baseMatches[0] ?? null;
}

function matchAdmittedFact(
  ingredientName: string,
  facts: readonly AdmittedFact[],
): { match: AdmittedFact | null; ambiguous: boolean } {
  const norm = ingredientName.trim().toLowerCase();
  const matches = facts.filter((f) => f.name !== null && f.name.trim().toLowerCase() === norm);
  if (matches.length === 0) return { match: null, ambiguous: false };
  const distinctRefIds = new Set(matches.map((m) => m.refId));
  if (distinctRefIds.size > 1) return { match: null, ambiguous: true };
  return { match: matches[0], ambiguous: false };
}

function matchAdmittedUniverseItem(
  ingredientName: string,
  admittedUniverseSet: ReadonlySet<string>,
  avoidSet: ReadonlySet<string>,
): { match: DbFood | null; ambiguous: boolean } {
  const norm = ingredientName.trim().toLowerCase();
  const matches: DbFood[] = [];
  for (const id of admittedUniverseSet) {
    const row = dbFood(id);
    if (!row) continue;
    if (inAvoidFamily([row.name, row.sr], avoidSet)) continue;
    const itemName = row.name.trim().toLowerCase();
    const srName = row.sr.trim().toLowerCase();
    if (itemName === norm || srName === norm) {
      matches.push(row);
    }
  }
  if (matches.length === 0) return { match: null, ambiguous: false };
  if (matches.length > 1) return { match: null, ambiguous: true };
  return { match: matches[0], ambiguous: false };
}

type ViewerAdmission = {
  token: RulesToken;
  policy: Awaited<ReturnType<typeof readPolicyProfile>>;
  families: Set<string>;
  flags: PolicyPreferenceFlag[];
  admittedFacts: AdmittedFact[];
  admittedUniverseSet: Set<string>;
  swapFacts: AdmittedFact[];
  swapRefFoods: Map<string, SwapFood>;
};

async function loadViewerAdmission(
  client: SupabaseClient,
  userId: string,
): Promise<ViewerAdmission> {
  let review: Awaited<ReturnType<typeof getRuleReviewStatus>>;
  try {
    review = await getRuleReviewStatus(client, userId);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(503, "admission_unavailable", "Could not verify your rule review status.");
  }
  if (review.required) {
    throw new HttpError(409, "rule_review_required", "Confirm your dietary rule review first.");
  }

  let candidates: Awaited<ReturnType<typeof candidateFoods>>;
  let policy: Awaited<ReturnType<typeof readPolicyProfile>>;
  let avoidNames: string[];
  try {
    const [cand, pol, avoidList, membershipAvoids] = await Promise.all([
      candidateFoods(client, userId),
      readPolicyProfile(client, userId, new Date()),
      readAvoidList(client, userId),
      fetchAllRows<{ name_norm: string }>((from, to) =>
        client
          .from("food_membership_revisions")
          .select("name_norm")
          .eq("user_id", userId)
          .eq("status", "avoid")
          .order("name_norm")
          .range(from, to),
      ),
    ]);
    candidates = cand;
    policy = pol;
    avoidNames = [...avoidList.names, ...membershipAvoids.map((m) => m.name_norm)];
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(503, "admission_unavailable", "Your food rules could not be checked right now.");
  }

  const token = parseRulesToken(candidates.token);
  if (!token) {
    throw new HttpError(503, "admission_unavailable", "Your food rules could not be checked right now.");
  }

  const families = avoidFamilies(avoidNames);
  const flags = normalizePreferenceFlags(candidates.flags ?? []);
  const admittedRefSet = new Set(candidates.admittedRefIds);
  const rawFacts = (candidates.admittedFacts ?? []).filter((fact) => admittedRefSet.has(fact.refId));
  const admittedUniverseSet = new Set(candidates.admittedUniverseIds);

  const safeFacts = rawFacts.filter((fact) => {
    if (!fact.name) return false;
    if (inAvoidFamily([fact.name, baseFoodName(fact.name)], families)) return false;
    const verdict = evaluatePolicy(policy.profile, {
      foodRefId: fact.refId,
      allergenTags: null,
      category: null,
      onEatsList: true,
      onAvoidList: false,
      foodName: fact.name,
      preferenceFlags: flags,
      profileRules: policy.profile.profileRules,
    });
    return verdict.verdict !== "blocked";
  });

  let refFoods: Map<string, SwapFood>;
  try {
    const swapData = await readSwapFoods(client, [], safeFacts);
    const liveToken = await readRulesToken(client, userId);
    if (!sameRulesToken(liveToken, token)) {
      throw new HttpError(409, "rules_changed", "Your food rules just changed. Check again.");
    }
    refFoods = swapData.refs;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(503, "admission_unavailable", "Your food rules could not be checked right now.");
  }

  // Build the combined swap pool from already-admitted refs and (in open world) admitted universe foods.
  const swapFacts: AdmittedFact[] = [...safeFacts];
  const swapRefFoods = new Map<string, SwapFood>(refFoods);
  const seenNames = new Set(safeFacts.map((f) => (f.name ?? "").trim().toLowerCase()));
  const seenGraphKeys = new Set(
    [...refFoods.values()].map((f) => f.graphKey).filter((k): k is string => Boolean(k)),
  );

  for (const universeId of admittedUniverseSet) {
    const row = dbFood(universeId);
    if (!row) continue;
    if (seenGraphKeys.has(row.id) || seenNames.has(row.name.trim().toLowerCase())) continue;
    if (inAvoidFamily([row.name, row.sr, baseFoodName(row.name)], families)) continue;
    const per100 = validPer100gMacros(row.per100g);
    if (!per100) continue;
    const syntheticRefId = `universe:${row.id}`;
    swapFacts.push({
      refId: syntheticRefId,
      name: row.name,
      nutrition: { protein: per100.protein, carbs: per100.carbs, fat: per100.fat },
      kind: "user",
      catalogFoodId: null,
      catalogRevisionId: null,
    });
    swapRefFoods.set(syntheticRefId, {
      identity: syntheticRefId,
      graphKey: row.id,
      plate: ownPlateEvidence(row.name),
    });
    seenGraphKeys.add(row.id);
    seenNames.add(row.name.trim().toLowerCase());
  }

  return {
    token,
    policy,
    families,
    flags,
    admittedFacts: rawFacts,
    admittedUniverseSet,
    swapFacts,
    swapRefFoods,
  };
}

type EvaluatedIngredient = {
  seq: number;
  name: string;
  grams: number | null;
  status: "pass" | "blocked";
  reasonCode: AdaptIngredientReasonCode | null;
  reason: string | null;
  per100g: ValidPer100g | null;
  nutrition: AdaptMacros | null;
  foodRefId: string | null;
  catalogRevisionId: number | null;
  universeId: string | null;
  plate: PlateFoodEvidence;
  graphKey: string | null;
  identity: string | null;
};

function evaluateIngredientForViewer(
  seq: number,
  raw: RecipeIngredientInput,
  admission: ViewerAdmission,
): EvaluatedIngredient {
  const name = typeof raw?.name === "string" ? raw.name.trim() : "";
  const grams =
    typeof raw?.grams === "number"
    && Number.isFinite(raw.grams)
    && raw.grams > 0
    && raw.grams <= MAX_RECIPE_INGREDIENT_GRAMS
      ? round2(raw.grams)
      : null;

  const refDb = name ? lookupReferenceDbFood(name) : null;
  const refPer100 = refDb ? validPer100gMacros(refDb.per100g) : null;
  const refNutrition = refPer100 && grams !== null ? scaleMacros(refPer100, grams) : null;
  const refPlate = refDb ? ownPlateEvidence(refDb.name) : UNKNOWN_PLATE;
  const refGraphKey = refDb?.id ?? null;
  const refIdentity = refDb ? `universe:${refDb.id}` : null;

  const blocked = (
    reasonCode: AdaptIngredientReasonCode,
    reason: string,
    useRefNutrition = true,
  ): EvaluatedIngredient => ({
    seq,
    name: name || "Unnamed ingredient",
    grams,
    status: "blocked",
    reasonCode,
    reason,
    per100g: useRefNutrition ? refPer100 : null,
    nutrition: useRefNutrition ? refNutrition : null,
    foodRefId: null,
    catalogRevisionId: null,
    universeId: null,
    plate: refPlate,
    graphKey: refGraphKey,
    identity: refIdentity,
  });

  if (!name) {
    return blocked("unverified", "This ingredient is missing a name.", false);
  }
  if (grams === null) {
    return blocked("missing_grams", `${name} has no gram amount.`, false);
  }

  if (inAvoidFamily([name, baseFoodName(name)], admission.families)) {
    return blocked("avoid", `${name} is on your Avoid list.`);
  }

  const nameVerdict = evaluatePolicy(admission.policy.profile, {
    foodRefId: null,
    allergenTags: null,
    category: null,
    onEatsList: false,
    onAvoidList: false,
    foodName: name,
    preferenceFlags: admission.flags,
    profileRules: admission.policy.profile.profileRules,
  });
  if (nameVerdict.verdict === "blocked") {
    return blocked("policy", `${name} ${reasonFragment(nameVerdict.reason)}`);
  }

  const factMatch = matchAdmittedFact(name, admission.admittedFacts);
  if (factMatch.ambiguous) {
    return blocked("ambiguous", `${name} matches more than one food under your rules.`);
  }
  if (factMatch.match) {
    const fact = factMatch.match;
    if (fact.name && inAvoidFamily([fact.name], admission.families)) {
      return blocked("avoid", `${name} is on your Avoid list.`);
    }
    const per100 = validPer100gMacros(
      fact.nutrition as { protein: number; carbs: number; fat: number; kcal?: number | null } | null,
    );
    if (!per100) {
      return blocked("missing_nutrition", `${name} has unknown nutrition under your rules.`, false);
    }
    const swapFood = admission.swapRefFoods.get(fact.refId);
    return {
      seq,
      name,
      grams,
      status: "pass",
      reasonCode: null,
      reason: null,
      per100g: per100,
      nutrition: scaleMacros(per100, grams),
      foodRefId: fact.refId,
      catalogRevisionId: fact.catalogRevisionId,
      universeId: null,
      plate: swapFood?.plate ?? ownPlateEvidence(name),
      graphKey: swapFood?.graphKey ?? refGraphKey,
      identity: swapFood?.identity ?? `ref:${fact.refId}`,
    };
  }

  const uniMatch = matchAdmittedUniverseItem(name, admission.admittedUniverseSet, admission.families);
  if (uniMatch.ambiguous) {
    return blocked("ambiguous", `${name} matches more than one food under your rules.`);
  }
  if (uniMatch.match) {
    const per100 = validPer100gMacros(uniMatch.match.per100g);
    if (!per100) {
      return blocked("missing_nutrition", `${name} has unknown nutrition under your rules.`, false);
    }
    return {
      seq,
      name,
      grams,
      status: "pass",
      reasonCode: null,
      reason: null,
      per100g: per100,
      nutrition: scaleMacros(per100, grams),
      foodRefId: null,
      catalogRevisionId: null,
      universeId: `universe:${uniMatch.match.id}`,
      plate: ownPlateEvidence(uniMatch.match.name),
      graphKey: uniMatch.match.id,
      identity: `universe:${uniMatch.match.id}`,
    };
  }

  return blocked("unverified", `${name} is not verified under your food rules.`, refDb !== null);
}

function readRecipeFromPost(post: SocialPostDbRow): {
  title: string;
  ingredients: RecipeIngredientInput[];
  steps: string[];
} {
  const payload = post.recipe_payload;
  const title = payload?.title?.trim() ?? "";
  if (!payload || !title) {
    throw new HttpError(400, "no_recipe_payload", "This post does not contain a recipe to adapt.");
  }
  if (!Array.isArray(payload.ingredients) || payload.ingredients.length === 0) {
    throw new HttpError(422, "recipe_unverified", "This meal has no ingredients to adapt yet.");
  }
  const steps = Array.isArray(payload.steps)
    ? payload.steps
      .filter((s): s is string => typeof s === "string")
      .map((s) => s.trim())
      .filter(Boolean)
    : [];
  return { title, ingredients: payload.ingredients, steps };
}

export async function previewAdaptRecipe(
  admin: SupabaseClient,
  client: SupabaseClient,
  ctx: AdultSocialContext & { publicProfileId: string },
  postId: string,
): Promise<AdaptPreviewResponse> {
  const { post, creator } = await readPublishedPostWithCreator(admin, postId, ctx.publicProfileId);
  const { title, ingredients, steps } = readRecipeFromPost(post);
  const admission = await loadViewerAdmission(client, ctx.userId);

  const evaluated = ingredients.map((ing, idx) => evaluateIngredientForViewer(idx, ing, admission));
  const passingPlates = evaluated
    .filter((item) => item.status === "pass")
    .map((item) => item.plate);

  const swapFactById = new Map(admission.swapFacts.map((f) => [f.refId, f]));
  // A food the recipe already holds is no replacement: it would only list that food twice.
  const inRecipe = new Set(evaluated.map((item) => baseFoodName(item.name)));
  const newFoods = admission.swapFacts.filter((f) => !f.name || !inRecipe.has(baseFoodName(f.name)));

  const previewIngredients: AdaptIngredientPreview[] = evaluated.map((item) => {
    if (item.status === "pass") {
      return {
        seq: item.seq,
        name: item.name,
        foodDbId: item.graphKey,
        foodRefId: item.foodRefId,
        grams: item.grams,
        status: "pass",
        reasonCode: null,
        reason: null,
        nutrition: item.nutrition,
        replacements: [],
      };
    }

    let replacements: AdaptReplacement[] = [];
    if (item.grams !== null && item.per100g !== null) {
      const own = {
        protein: item.per100g.protein / 100,
        carbs: item.per100g.carbs / 100,
        fat: item.per100g.fat / 100,
      };
      const candidates = rankSwapCandidates({
        own,
        lineRefId: item.foodRefId,
        lineFood: { identity: item.identity, graphKey: item.graphKey, plate: item.plate },
        others: passingPlates,
        facts: newFoods,
        refFoods: admission.swapRefFoods,
        flags: admission.flags,
        token: admission.token,
        limit: MAX_ADAPT_REPLACEMENTS,
      });
      replacements = candidates.flatMap((cand): AdaptReplacement[] => {
        const fact = swapFactById.get(cand.foodRefId);
        const per100 = validPer100gMacros(fact?.nutrition ?? {
          protein: cand.perGram.protein * 100,
          carbs: cand.perGram.carbs * 100,
          fat: cand.perGram.fat * 100,
          kcal: cand.perGram.kcal * 100,
        });
        if (!per100) return [];
        return [{
          foodRefId: cand.foodRefId,
          foodDbId: admission.swapRefFoods.get(cand.foodRefId)?.graphKey ?? null,
          name: cand.name,
          grams: item.grams as number,
          nutrition: scaleMacros(per100, item.grams as number),
        }];
      });
    }

    return {
      seq: item.seq,
      name: item.name,
      foodDbId: item.graphKey,
      foodRefId: item.foodRefId,
      grams: item.grams,
      status: "blocked",
      reasonCode: item.reasonCode,
      reason: item.reason,
      nutrition: item.nutrition,
      replacements,
    };
  });

  return {
    postId: post.id,
    title,
    servings: 1,
    creator: {
      handle: creator.handle,
      displayName: creator.displayName,
    },
    steps,
    rulesToken: {
      rulesVersion: admission.token.rulesVersion,
      evidenceVersion: admission.token.evidenceVersion,
    },
    before: computeBeforeMacros(previewIngredients),
    ingredients: previewIngredients,
    minIngredientsToOmit: MIN_INGREDIENTS_TO_OMIT,
  };
}

type ResolvedSaveItem = {
  seq: number;
  grams: number;
  foodRefId: string;
  catalogRevisionId: number | null;
};

function itemsMatchExisting(
  existing: readonly { seq?: unknown; food_ref_id?: unknown; grams?: unknown }[],
  desired: readonly ResolvedSaveItem[],
): boolean {
  if (existing.length !== desired.length) return false;
  const sortedExisting = [...existing].sort((a, b) => Number(a.seq ?? 0) - Number(b.seq ?? 0));
  const sortedDesired = [...desired].sort((a, b) => a.seq - b.seq);
  return sortedDesired.every((item, idx) => {
    const row = sortedExisting[idx];
    return (
      Number(row.seq) === item.seq
      && String(row.food_ref_id ?? "") === item.foodRefId
      && Math.abs(Number(row.grams ?? NaN) - item.grams) < 0.01
    );
  });
}

async function readExistingAdaptedRecipe(
  admin: SupabaseClient,
  userId: string,
  deterministicRecipeId: string,
  resolvedItems: readonly ResolvedSaveItem[],
  postId: string,
  creator: PublishedPostCreator,
  fallbackNutrition: AdaptMacros,
): Promise<AdaptSaveResponse | null> {
  const { data: existingRecipeData, error: existingErr } = await admin
    .from("recipes")
    .select("id, name, deleted_at")
    .eq("id", deterministicRecipeId)
    .eq("user_id", userId)
    .maybeSingle();
  if (existingErr) {
    throw new HttpError(503, "recipe_adapt_failed", "Could not check your saved recipes.");
  }
  const existingRecipe = (existingRecipeData ?? null) as {
    id: string;
    name: string;
    deleted_at: string | null;
  } | null;
  if (!existingRecipe) return null;
  if (existingRecipe.deleted_at) {
    throw new HttpError(
      409,
      "request_id_conflict",
      "That request was already used for a removed recipe.",
    );
  }

  const { data: existingRevData } = await admin
    .from("recipe_revisions")
    .select("id, nutrients_per_serving")
    .eq("recipe_id", deterministicRecipeId)
    .order("rev", { ascending: false })
    .limit(1)
    .maybeSingle();
  const existingRev = (existingRevData ?? null) as {
    id?: string;
    nutrients_per_serving?: Record<string, unknown> | null;
  } | null;
  if (!existingRev?.id) return null;

  const { data: existingItemsData } = await admin
    .from("recipe_items")
    .select("seq, food_ref_id, grams")
    .eq("recipe_revision_id", existingRev.id);
  const existingItems = (existingItemsData ?? []) as {
    seq?: unknown;
    food_ref_id?: unknown;
    grams?: unknown;
  }[];
  if (existingItems.length === 0) return null;

  if (!itemsMatchExisting(existingItems, resolvedItems)) {
    throw new HttpError(
      409,
      "request_id_conflict",
      "That request was already used for a different set of changes.",
    );
  }

  const stored = existingRev.nutrients_per_serving ?? null;
  const numOr = (val: unknown, fb: number | null) =>
    typeof val === "number" && Number.isFinite(val) ? round2(val) : fb;
  const nutrition: AdaptMacros = stored
    ? {
        kcal: numOr(stored.energy_kcal, fallbackNutrition.kcal),
        proteinG: numOr(stored.protein, fallbackNutrition.proteinG),
        carbsG: numOr(stored.carbohydrate, fallbackNutrition.carbsG),
        fatG: numOr(stored.fat_total, fallbackNutrition.fatG),
      }
    : fallbackNutrition;

  return {
    ok: true,
    idempotent: true,
    recipe: {
      recipeId: deterministicRecipeId,
      revisionId: existingRev.id,
      name: existingRecipe.name,
      ingredientCount: existingItems.length,
      adapted: true,
      attribution: {
        postId,
        handle: creator.handle,
        displayName: creator.displayName,
      },
      nutrition,
    },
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
  const { title, ingredients } = readRecipeFromPost(post);
  const admission = await loadViewerAdmission(client, ctx.userId);

  if (!sameRulesToken(input.rulesToken, admission.token)) {
    throw new HttpError(
      409,
      "rules_changed",
      "Your food rules changed since you opened this meal. Check again before saving.",
    );
  }

  const choiceBySeq = new Map(input.choices.map((c) => [c.seq, c]));
  for (const seq of choiceBySeq.keys()) {
    if (seq < 0 || seq >= ingredients.length) {
      throw new HttpError(400, "invalid_choice", "Unknown ingredient in adaptation choices.");
    }
  }

  const swapFactById = new Map(admission.swapFacts.map((f) => [f.refId, f]));
  const resolvedItems: ResolvedSaveItem[] = [];
  const universeLookups: { seq: number; grams: number; universeId: string; name: string }[] = [];
  const finalPlates: PlateFoodEvidence[] = [];

  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;
  let totalKcal = 0;
  let omittedCount = 0;

  for (let idx = 0; idx < ingredients.length; idx += 1) {
    const choice = choiceBySeq.get(idx) ?? { seq: idx, action: "keep" as const };
    const evaluated = evaluateIngredientForViewer(idx, ingredients[idx], admission);

    if (choice.action === "omit") {
      omittedCount += 1;
      continue;
    }

    if (choice.action === "replace") {
      if (evaluated.grams === null) {
        throw new HttpError(
          422,
          "recipe_unverified",
          `${evaluated.name} has no gram amount, so it cannot be replaced.`,
        );
      }
      const replacementFact = swapFactById.get(choice.foodRefId);
      if (!replacementFact || !replacementFact.name) {
        throw new HttpError(
          422,
          "recipe_policy_blocked",
          "A chosen replacement does not fit your current food rules.",
        );
      }
      if (inAvoidFamily([replacementFact.name, baseFoodName(replacementFact.name)], admission.families)) {
        throw new HttpError(
          422,
          "recipe_policy_blocked",
          `${replacementFact.name} is on your Avoid list, so this meal was not saved.`,
        );
      }
      const per100 = validPer100gMacros(
        replacementFact.nutrition as { protein: number; carbs: number; fat: number; kcal?: number | null } | null,
      );
      if (!per100) {
        throw new HttpError(
          422,
          "recipe_unverified",
          `${replacementFact.name} is missing nutrition data.`,
        );
      }
      const scale = evaluated.grams / 100;
      totalProtein += per100.protein * scale;
      totalCarbs += per100.carbs * scale;
      totalFat += per100.fat * scale;
      totalKcal += per100.kcal * scale;
      finalPlates.push(admission.swapRefFoods.get(replacementFact.refId)?.plate ?? UNKNOWN_PLATE);

      if (replacementFact.refId.startsWith("universe:")) {
        universeLookups.push({
          seq: idx,
          grams: evaluated.grams,
          universeId: replacementFact.refId,
          name: replacementFact.name,
        });
      } else {
        resolvedItems.push({
          seq: idx,
          grams: evaluated.grams,
          foodRefId: replacementFact.refId,
          catalogRevisionId: replacementFact.catalogRevisionId,
        });
      }
      continue;
    }

    // Keep original ingredient: MUST pass live admission at save time
    if (evaluated.status !== "pass" || evaluated.grams === null || !evaluated.per100g) {
      const code = evaluated.reasonCode === "avoid" || evaluated.reasonCode === "policy"
        ? "recipe_policy_blocked"
        : "recipe_unverified";
      throw new HttpError(
        422,
        code,
        evaluated.reason ?? `${evaluated.name} does not fit your current food rules.`,
      );
    }

    const scale = evaluated.grams / 100;
    totalProtein += evaluated.per100g.protein * scale;
    totalCarbs += evaluated.per100g.carbs * scale;
    totalFat += evaluated.per100g.fat * scale;
    totalKcal += evaluated.per100g.kcal * scale;
    finalPlates.push(evaluated.plate);

    if (evaluated.universeId) {
      universeLookups.push({
        seq: idx,
        grams: evaluated.grams,
        universeId: evaluated.universeId,
        name: evaluated.name,
      });
    } else if (evaluated.foodRefId) {
      resolvedItems.push({
        seq: idx,
        grams: evaluated.grams,
        foodRefId: evaluated.foodRefId,
        catalogRevisionId: evaluated.catalogRevisionId,
      });
    }
  }

  const finalCount = resolvedItems.length + universeLookups.length;
  if (finalCount === 0) {
    throw new HttpError(422, "too_few_ingredients", "Keep at least 2 ingredients to save.");
  }
  if (omittedCount > 0 && finalCount < MIN_INGREDIENTS_TO_OMIT) {
    throw new HttpError(
      422,
      "too_few_ingredients",
      "A recipe needs at least 2 ingredients when you leave one out.",
    );
  }

  if (!checkPlateRules(admission.flags, finalPlates).ok) {
    throw new HttpError(
      422,
      "recipe_policy_blocked",
      "These ingredients cannot be combined under your food rules.",
    );
  }

  if (universeLookups.length > 0) {
    const refs = await universeFoodRefs(
      admin,
      ctx.userId,
      universeLookups.map((u) => u.universeId),
    );
    for (const item of universeLookups) {
      const ref = refs[item.universeId];
      if (!ref) {
        throw new HttpError(
          422,
          "recipe_unverified",
          `${item.name} is not in your verified foods right now.`,
        );
      }
      resolvedItems.push({
        seq: item.seq,
        grams: item.grams,
        foodRefId: ref.foodRefId,
        catalogRevisionId: ref.catalogFoodRevisionId,
      });
    }
  }

  resolvedItems.sort((a, b) => a.seq - b.seq);
  const renumbered = resolvedItems.map((item, idx) => ({ ...item, seq: idx }));

  // Re-check rules clock right before write so a concurrent rule change never slips past.
  const finalToken = await readRulesToken(client, ctx.userId).catch(() => null);
  if (!sameRulesToken(finalToken, admission.token)) {
    throw new HttpError(
      409,
      "rules_changed",
      "Your food rules changed since you opened this meal. Check again before saving.",
    );
  }

  const totalGrams = round2(renumbered.reduce((sum, item) => sum + item.grams, 0));
  const nutrients = {
    protein: round4(totalProtein),
    carbohydrate: round4(totalCarbs),
    fat_total: round4(totalFat),
    energy_kcal: round4(totalKcal),
  };
  const displayNutrition: AdaptMacros = {
    kcal: round2(totalKcal),
    proteinG: round2(totalProtein),
    carbsG: round2(totalCarbs),
    fatG: round2(totalFat),
  };

  const deterministicRecipeId = await uuidV5(
    SOCIAL_RECIPE_ADAPT_NAMESPACE,
    `${ctx.userId}:${post.id}:${input.requestId}`,
  );

  const existingHit = await readExistingAdaptedRecipe(
    admin,
    ctx.userId,
    deterministicRecipeId,
    renumbered,
    post.id,
    creator,
    displayNutrition,
  );
  if (existingHit) return existingHit;

  const recipeName = formatAdaptedRecipeName(title, creator.handle);
  const { data: recipeRow, error: recipeErr } = await admin
    .from("recipes")
    .insert({
      id: deterministicRecipeId,
      name: recipeName,
      user_id: ctx.userId,
      rev: 1,
      servings: 1,
      yield_grams: totalGrams > 0 ? totalGrams : null,
    })
    .select("id")
    .single();

  if (recipeErr || !recipeRow) {
    const errCode = (recipeErr as { code?: string } | null)?.code;
    if (errCode === "23505") {
      const raced = await readExistingAdaptedRecipe(
        admin,
        ctx.userId,
        deterministicRecipeId,
        renumbered,
        post.id,
        creator,
        displayNutrition,
      );
      if (raced) return raced;
    }
    throw new HttpError(503, "recipe_adapt_failed", "Could not save your adapted recipe.");
  }

  const recipeId = String((recipeRow as { id: string }).id);
  const cleanupInsertedRecipe = async () => {
    await admin.from("recipe_revisions").delete().eq("recipe_id", recipeId);
    await admin.from("recipes").delete().eq("id", recipeId).eq("user_id", ctx.userId);
  };

  const { data: revRow, error: revErr } = await admin
    .from("recipe_revisions")
    .insert({
      recipe_id: recipeId,
      rev: 1,
      nutrients_per_serving: nutrients,
    })
    .select("id")
    .single();
  if (revErr || !revRow) {
    await cleanupInsertedRecipe();
    throw new HttpError(503, "recipe_adapt_failed", "Could not save your adapted recipe.");
  }
  const revisionId = String((revRow as { id: string }).id);

  const { error: itemsErr } = await admin.from("recipe_items").insert(
    renumbered.map((item) => ({
      recipe_revision_id: revisionId,
      seq: item.seq,
      qty: item.grams,
      unit: "g",
      food_ref_id: item.foodRefId,
      grams: item.grams,
      food_revision_id: item.catalogRevisionId,
      state: "raw",
    })),
  );
  if (itemsErr) {
    await admin.from("recipe_items").delete().eq("recipe_revision_id", revisionId);
    await cleanupInsertedRecipe();
    throw new HttpError(503, "recipe_adapt_failed", "Could not save recipe ingredients.");
  }

  // Keep creator post attribution the same way Save recipe keeps it.
  const { error: reactionErr } = await admin
    .schema("social")
    .from("post_reactions")
    .upsert(
      { post_id: post.id, viewer_profile_id: ctx.publicProfileId, kind: "save_recipe" },
      { onConflict: "post_id,viewer_profile_id,kind" },
    );
  if (reactionErr) {
    await admin.from("recipe_items").delete().eq("recipe_revision_id", revisionId);
    await cleanupInsertedRecipe();
    throw new HttpError(503, "social_unavailable", "Could not record saved recipe attribution.");
  }
  await recordFeedEventNonFatal(admin, ctx.publicProfileId, post.id, "save_recipe");

  return {
    ok: true,
    idempotent: false,
    recipe: {
      recipeId,
      revisionId,
      name: recipeName,
      ingredientCount: renumbered.length,
      adapted: true,
      attribution: {
        postId: post.id,
        handle: creator.handle,
        displayName: creator.displayName,
      },
      nutrition: displayNutrition,
    },
  };
}
