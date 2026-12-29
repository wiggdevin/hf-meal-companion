import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";
import { readDietFlags } from "@/lib/profile/stored-diet-flags";
import { activeProfile } from "@/lib/server/targets";
import { accountDay } from "@/lib/server/account-day";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import {RecipeRulesUnchecked, acceptedSelectionRuleMarks, candidateRuleMark, loadMarkedRecipeDetail, loadRecipeCandidates, loadRecipeDetail,
} from "@/lib/server/recipe-candidates";
import { adaptRecipeServing, suggestedServingFraction } from "@/lib/recipes/adapt";
import { planShoppingPeriod, periodWindows, type KeptSlot, type PlanSlot } from "@/lib/shopping/planner";
import { getPeriod, listPantry } from "@/lib/shopping/repository";
import { boughtButShort, preserveEditedLines } from "@/lib/shopping/preserve";
import { withPreviewPrice } from "@/lib/server/preview-price";
import { ingredientIdentity } from "@/lib/shopping/ingredient-identity";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import type { Macros, SlotOverride } from "@/lib/types";
import { authoritativeSlotTarget } from "@/lib/recipes/slot-target";
import { loggedEntries } from "@/lib/server/day-context";
import { scheduleFieldsFromRow } from "@/lib/plan-schedule";
import {confirmFallbacks, coverageOccasionForSlot, describeFallbacks, parseCoverage, placeCoverage, scheduleMealCount, slotClocksFor,
  type CoverageFallback, type CoverageLabel, type PlanSchedule,} from "@/lib/shopping/coverage";
import { normalizeMealPeople, type MealPeopleKey } from "@/lib/shopping/diners";
import type {AcceptedRecipeSelection, RecipePreviewResult, ShoppingPreviewResult, recipePreviewBody, shoppingPreviewBody,
} from "@/lib/shopping/preview-contract";
import { accountTasteValues } from "@/lib/server/meal-snapshot-v3";
export const noStore = { "Cache-Control": "no-store" };
const MACROS = ["kcal", "protein", "carbs", "fat"] as const;
const RULES_UNCHECKED = "This recipe could not be checked against your current food rules.";
const day = (v: string) => new Date(`${v}T00:00:00Z`);
const addDay = (v: string, n: number) => new Date(day(v).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const partialList = () => new HttpError(503, "shopping_unavailable", "Shopping is unavailable. Try again shortly.");
const mealLabel = (slotId: string, occasion?: string) =>
  occasion && occasion !== "other"
    ? `${occasion[0].toUpperCase()}${occasion.slice(1)} (Meal ${slotId.slice(5)})` : `Meal ${slotId.slice(5)}`;
const unfilledLine = (slot: { localDate: string; slotId: string; reasons: string[] }, occasion?: string) =>
  `No ${occasion && occasion !== "other" ? `${occasion} ` : ""}recipe fits Meal ${slot.slotId.slice(5)} on ${slot.localDate}: ` +
  slot.reasons.join(" ");
const slotKey = (r: { localDate: string; slotId: string }) => `${r.localDate}:${r.slotId}`;
const notFoundPreview = () => new HttpError(404, "not_found", "Preview not found.");
function dbError(error: { code?: string; message: string } | null): void {
  if (!error) return;
  const code = error.code ?? "";
  if (["40001", "40P01", "55P03", "23505"].includes(code)) throw new HttpError(409, "stale_preview", "This plan changed. Preview again.");
  if (code === "P0002") throw notFoundPreview();
  if (["22023", "22P02"].includes(code)) throw new HttpError(422, "infeasible_plan", "This plan cannot be accepted.");
  throw new HttpError(503, "recipe_plan_unavailable", "Recipe planning is unavailable.", { cause: error });
}
const must = async <T>(q: PromiseLike<{ data: T; error: { code?: string; message: string } | null }>): Promise<T> => {
  const res = await q; dbError(res.error); return res.data;
};
/** Sum of account plan rev and global catalog rev; SQL preview/accept compare the same sum under locks. */
async function stateRevision(client: SupabaseClient, userId: string): Promise<number> {
  const [row, catalog] = await Promise.all([must(client.from("recipe_plan_state").select("rev").eq("user_id", userId).maybeSingle()),
    must(client.from("recipe_catalog_clock").select("rev").eq("id", 1).maybeSingle()),]);
  return Number(row?.rev ?? 0) + Number(catalog?.rev ?? 0);
}
async function target(client: SupabaseClient, userId: string, date: string) {
  const row = await activeProfile(client, userId, date);
  if (!row?.training_macros || !row.rest_macros) throw new HttpError(409, "needs_profile", "Finish your profile before planning recipes.");
  return row;
}
async function planSelection(client: SupabaseClient, userId: string, date: string, slotId: string) {
  const row = await must(client.from("recipe_plan_selections").select("id,plan_revision,superseded_at")
    .eq("user_id", userId).eq("local_date", date).eq("slot_id", slotId).maybeSingle());
  return { revision: Number(row?.plan_revision ?? 0), activeSelectionId: row && !row.superseded_at ? String(row.id) : null };
}
async function readSchedule(client: SupabaseClient, userId: string, trainingKcal: number | null | undefined): Promise<PlanSchedule> {
  const row = await must(client.from("user_settings").select("meals_per_day,slot_times,shift_minutes").eq("user_id", userId).maybeSingle());
  const value = Number(row?.meals_per_day);
  const mealsPerDay = Number.isInteger(value) && value >= 2 && value <= 6 ? value : null;
  return { mealCount: scheduleMealCount(mealsPerDay, trainingKcal), ...scheduleFieldsFromRow(row) };
}
type DayRow = {rev?: number; swaps?: Record<string, unknown> | null;
  item_overrides?: Record<string, unknown> | null; eaten_slots?: Record<string, unknown> | null;
} | null;
const baseline = (row: DayRow, slotId: string) => ({dayRevision: row?.rev ?? 0, swap: row?.swaps?.[slotId] ?? null,
  override: row?.item_overrides?.[slotId] ?? null, eaten: row?.eaten_slots?.[slotId] ?? null,});
function choice(recipe: RecipeCandidate, localDate: string, slotId: string, expectedPlanRevision: number, fraction = 1,
  slotBaseline = { dayRevision: 0, swap: null as unknown, override: null as unknown, eaten: null as unknown },
  expectedSelectionId: string | null = null) {
  let adaptation: ReturnType<typeof adaptRecipeServing>;
  try { adaptation = adaptRecipeServing(recipe, fraction, { retainedFractionBySeq: {} }); }
  catch (error) {
    if (error instanceof RangeError) throw new HttpError(400, "portion_out_of_range", error.message);
    throw error;
  }
  return {localDate, slotId, recipeId: recipe.recipeId, recipeRevisionId: recipe.revisionId, recipeName: recipe.name,
    servingFraction: fraction, ingredientSnapshot: adaptation.lines, nutritionSnapshot: adaptation.nutrition,
    exactFitAvailable: adaptation.exactFitAvailable, approximateFitAvailable: adaptation.approximateFitAvailable,
    evidenceIssues: adaptation.issues, expectedPlanRevision, expectedSelectionId, slotBaseline,};
}
async function storePreview(
  userId: string, kind: "recipe" | "shopping", proof: Record<string, unknown>, stateRev: number, expiresAt: string,
) {
  // Only the verified user's id crosses into the narrowly privileged issuer.
  const data = await must(adminClient().rpc("recipe_store_preview", {
    p_user_id: userId, p_kind: kind, p_proof: proof, p_state_rev: stateRev, p_expires_at: expiresAt,}));
  if (typeof data !== "string") throw new HttpError(503, "preview_unavailable");
  return data;
}
async function proofExpiry(client: SupabaseClient, userId: string): Promise<string> {
  const now = Date.now();
  let end = now + 30 * 60_000;
  const rows = await must(client.from("user_dietary_profiles").select("rules").eq("user_id", userId));
  for (const profile of rows ?? []) {
    for (const raw of Array.isArray(profile.rules) ? profile.rules : []) {
      const rule = raw as { expiresAt?: unknown; activeWindows?: { start?: unknown; end?: unknown }[] };
      const dates = [rule.expiresAt, ...(Array.isArray(rule.activeWindows) ? rule.activeWindows.flatMap((w) => [w.start, w.end]) : [])];
      for (const value of dates) {
        if (typeof value !== "string") continue;
        const time = Date.parse(value);
        if (!Number.isFinite(time)) throw new HttpError(409, "rule_review_required", "A dated food rule needs review.");
        if (time > now && time < end) end = time;
      }
    }
  }
  return new Date(end).toISOString();
}
export async function unsupportedPolicyForAccept(client: SupabaseClient, userId: string): Promise<string | null> {
  const [rules, settings, profiles] = await Promise.all([
    must(client.from("constraint_profiles").select("avoid_allergens,banned_categories,conditions").eq("user_id", userId).maybeSingle()),
    must(client.from("user_settings").select("diet_prefs").eq("user_id", userId).maybeSingle()),
    must(client.from("user_dietary_profiles").select("rules").eq("user_id", userId)),]);
  const hasConstraint = [rules?.avoid_allergens, rules?.banned_categories, rules?.conditions].some((v) => Array.isArray(v) && v.length > 0);
  const diet = readDietFlags(settings?.diet_prefs);
  const hasHard = (profiles ?? []).some((p) => (Array.isArray(p.rules) ? p.rules : []).some((raw) => {
    const r = raw as { strength?: string; confirmation?: string; hardBasis?: string | null };
    return r.strength === "never" && r.confirmation === "confirmed" && Boolean(r.hardBasis);
  }));
  return hasConstraint || !diet.readable || diet.flags.length > 0 || hasHard
    ? "This account's food rules need revision-specific evidence before a recipe can be saved." : null;
}
const previewRuleRead = async <T>(read: () => Promise<T>): Promise<T> => {
  try { return await read(); }
  catch (error) {
    if (error instanceof RecipeRulesUnchecked) throw error;
    throw new RecipeRulesUnchecked({ verdict: "unknown", reason: RULES_UNCHECKED });
  }
};
export async function previewRecipe(client: SupabaseClient, userId: string, recipeId: string, input: z.infer<typeof recipePreviewBody>,
): Promise<RecipePreviewResult> {
  const startRev = await stateRevision(client, userId);
  const profileRead = target(client, userId, input.date);
  const [detail, profile, schedule, revision, dayRow, logged] = await Promise.all([
    loadMarkedRecipeDetail(client, userId, recipeId, day(input.date)), profileRead,
    profileRead.then((row) => readSchedule(client, userId, row.training_macros?.kcal)),
    planSelection(client, userId, input.date, input.slotId),
    must(client.from("plan_days").select("rev,eaten_slots,day_type_override,item_overrides,swaps")
      .eq("user_id", userId).eq("local_date", input.date).maybeSingle()), loggedEntries(client, userId, input.date),]);
  if (Number(input.slotId.slice(5)) > schedule.mealCount) {
    throw new HttpError(400, "slot_unavailable", "Choose a meal slot in your current schedule.");
  }
  if (!detail) throw new HttpError(404, "not_found", "Recipe not found.");
  if (detail.rulesFingerprint === null) {
    throw new RecipeRulesUnchecked(detail.recipe.ruleMark ?? { verdict: "unknown", reason: RULES_UNCHECKED });
  }
  if (detail.recipe.eligibility.status !== "eligible") {
    throw new HttpError(422, "recipe_ineligible", detail.recipe.eligibility.reasons[0]?.message);
  }
  const unsupported = await previewRuleRead(() => unsupportedPolicyForAccept(client, userId));
  if (unsupported) throw new HttpError(422, "recipe_policy_requires_review", unsupported);
  if (dayRow?.eaten_slots?.[input.slotId]?.eaten_at) throw new HttpError(409, "already_eaten", "This meal has already been eaten.");
  const aimed = authoritativeSlotTarget(profile, input.date, schedule.mealCount, input.slotId, dayRow, logged.map(({ entry }) => entry));
  if (!aimed) throw new HttpError(409, "slot_unavailable", "This meal slot cannot be planned.");
  const selected = choice(detail.recipe, input.date, input.slotId, revision.revision,
    input.servingFraction ?? suggestedServingFraction(detail.recipe, aimed.kcal),
    baseline(dayRow, input.slotId), revision.activeSelectionId);
  const gap = Object.fromEntries(MACROS.map((k) => [k,
    selected.nutritionSnapshot[k]?.value == null ? null : Math.round((selected.nutritionSnapshot[k].value! - aimed[k]) * 10) / 10,
  ])) as Record<keyof Macros, number | null>;
  const authority = {targetRevisionId: profile.id, targetRevision: profile.rev,
    rulesFingerprint: detail.rulesFingerprint, planRevision: revision.revision, stateRevision: startRev,};
  const expiresAt = await previewRuleRead(() => proofExpiry(client, userId));
  const previewId = await storePreview(userId, "recipe",
    { authorityDate: input.date, authority, choices: [selected], blockingIssues: [] as string[] }, startRev, expiresAt);
  return {previewId, recipe: detail.recipe, servingFraction: selected.servingFraction,
    ingredientSnapshot: selected.ingredientSnapshot, nutritionSnapshot: selected.nutritionSnapshot,
    gap, mealTarget: aimed, exactFitAvailable: selected.exactFitAvailable, approximateFitAvailable: selected.approximateFitAvailable,
    evidenceIssues: selected.evidenceIssues, authority,
    ruleMark: candidateRuleMark(detail.recipe, selected.ingredientSnapshot), ruleFlags: detail.preferenceFlags ?? [],};
}
/** Withdrawn accepted recipes block only their own slot, never the whole period preview. */
async function keptRecipe(
  client: SupabaseClient, userId: string, row: { recipe_id: string; recipe_revision_id: string; local_date: string },
): Promise<RecipeCandidate | "withdrawn" | null> {
  try {
    const detail = await loadRecipeDetail(client, userId, row.recipe_id, day(row.local_date));
    return detail?.recipe.revisionId === row.recipe_revision_id ? detail.recipe : null;
  } catch (error) {
    if (error instanceof HttpError && error.status === 410) return "withdrawn";
    throw error;
  }
}
function mergePeriod(
  userId: string, id: string, draft: z.infer<typeof shoppingPreviewBody>["draft"], base?: ShoppingPeriod,
): ShoppingPeriod {
  const { mealPeople: rawPeople, ...draftRest } = draft;
  const mealPeople = normalizeMealPeople(rawPeople);
  const mp = mealPeople ? { mealPeople } : {};
  if (!base) return { ...draftRest, ...mp, id, userId, planRevision: 0, revision: 0 };
  const baseRest: Partial<ShoppingPeriod> = { ...base };
  delete baseRest.mealPeople;
  return { ...baseRest, ...draftRest, ...mp } as ShoppingPeriod;
}
export async function previewShopping(client: SupabaseClient, userId: string, input: z.infer<typeof shoppingPreviewBody>,
): Promise<ShoppingPreviewResult> {
  const draftId = input.periodId ?? randomUUID();
  if (periodWindows(mergePeriod(userId, draftId, input.draft)).length > 5) throw new HttpError(400, "bad_period", "Plan at most 31 days.");
  const startRev = await stateRevision(client, userId);
  const existing = input.periodId ? await getPeriod(client, userId, input.periodId) : null;
  if (existing && !existing.readComplete) throw partialList();
  if (existing && existing.period.revision !== input.expectedRevision) {
    throw new HttpError(409, "stale_revision", "This period changed. Preview again.");
  }
  const period = mergePeriod(userId, draftId, input.draft, existing?.period);
  const parsed = input.draft.mealCoverage.map(parseCoverage);
  if (!parsed.length || parsed.some((label) => label === null)) {
    throw new HttpError(400, "bad_coverage", "Choose breakfast, lunch, dinner, snack or meal 1–6.");
  }
  const coverage = parsed as CoverageLabel[];
  // Days already gone for this account are never planned or shopped for; today still counts.
  const { date: today } = await accountDay(client, userId, { purpose: "shopping preview", clientDay: input.today, requestZone: period.timezone });
  if (period.endDate < today) {
    throw new HttpError(400, "bad_period", "Every day on this list has passed. Choose new dates, then plan again.");
  }
  const from = period.startDate < today ? today : period.startDate;
  const profile = await target(client, userId, from);
  const transitions = await must(client.from("target_profiles").select("id,effective_from")
    .eq("user_id", userId).gt("effective_from", from).lte("effective_from", period.endDate).order("effective_from").limit(1));
  if (transitions?.length) {
    const change = String(transitions[0].effective_from);
    throw new HttpError(409, "target_changes_in_period",
      `A target revision starts on ${change}. Plan ${from} through ${addDay(change, -1)}, ` +
      `then start a new period on ${change}.`);
  }
  const schedule = await readSchedule(client, userId, profile.training_macros?.kcal);
  if (coverage.some((label) => label.kind === "slot" && Number(label.slotId.slice(5)) > schedule.mealCount)) {
    throw new HttpError(400, "slot_unavailable", "Choose meals in your current schedule.");
  }
  const [catalog, pantry, planned, acceptedRows, logDates] = await Promise.all([
    loadRecipeCandidates(client, userId, { query: "", limit: 64 }, day(from), () => accountTasteValues(client, userId)),
    listPantry(client, userId), must(client.from("plan_days").select("local_date,rev,eaten_slots,day_type_override,item_overrides,swaps")
      .eq("user_id", userId).gte("local_date", from).lte("local_date", period.endDate)),
    must(client.from("recipe_plan_selections")
      .select("id,local_date,slot_id,recipe_id,recipe_revision_id,recipe_name,serving_fraction,plan_revision")
      .eq("user_id", userId).gte("local_date", from).lte("local_date", period.endDate).is("superseded_at", null)),
    must(client.from("log_entries").select("local_date").eq("user_id", userId)
      .gte("local_date", from).lte("local_date", period.endDate).is("deleted_at", null)),]);
  const days = new Map((planned ?? []).map((row) => [row.local_date, row]));
  const accepted = new Map((acceptedRows ?? []).map((row) => [`${row.local_date}:${row.slot_id}`, row]));
  const loggedByDate = new Map(await Promise.all([...new Set((logDates ?? []).map((r) => r.local_date as string))]
    .map(async (d) => [d, (await loggedEntries(client, userId, d)).map(({ entry }) => entry)] as const)));
  const [slots, blockedEdits, fallbacks]: [PlanSlot[], string[], CoverageFallback[]] = [[], [], []];
  const keptRows: (NonNullable<typeof acceptedRows>[number] & { occasion?: PlanSlot["occasion"]; coverageKey?: MealPeopleKey })[] = [];
  for (let date = from; date <= period.endDate; date = addDay(date, 1)) {
    const row = days.get(date);
    const clocks = slotClocksFor(schedule, row?.item_overrides as Record<string, unknown> | null | undefined);
    const placed = placeCoverage(coverage, date, clocks);
    fallbacks.push(...placed.fallbacks);
    for (const clock of placed.slots) {
      const { slotId, occasion } = clock;
      const coverageKey = coverageOccasionForSlot(clock, placed.fallbacks);
      // Eaten ticks freeze the plate without followPlan; skip them instead of treating them as user edits.
      if ((row?.eaten_slots?.[slotId] as { eaten_at?: string } | undefined)?.eaten_at) continue;
      const override = row?.item_overrides?.[slotId] as SlotOverride | undefined;
      if (row?.swaps?.[slotId] || (override && !override.followPlan)) {
        blockedEdits.push(`${mealLabel(slotId, occasion)} on ${date} has a saved edit or swap.`); continue;
      }
      const chosen = accepted.get(`${date}:${slotId}`);
      if (chosen) { keptRows.push({ ...chosen, occasion, ...(coverageKey ? { coverageKey } : {}) }); continue; }
      const aimed = authoritativeSlotTarget(profile, date, schedule.mealCount, slotId, row ?? null, loggedByDate.get(date) ?? []);
      slots.push({localDate: date, slotId, targetKcal: aimed?.kcal ?? null, targetProtein: aimed?.protein ?? null,
        occasion, ...(coverageKey ? { coverageKey } : {}),});
    }
  }
  if (slots.length + keptRows.length + blockedEdits.length > 186) throw new HttpError(400, "too_many_slots");
  const [kept, keptBlocked, keptKept]: [KeptSlot[], string[], string[]] = [[], [], []];
  for (const row of keptRows) {
    const label = `${row.recipe_name} on ${row.local_date} Meal ${String(row.slot_id).slice(5)}`;
    const recipe = catalog.candidates.find((item) => item.revisionId === row.recipe_revision_id) ?? await keptRecipe(client, userId, row);
    if (recipe === "withdrawn" || !recipe) {
      const why = recipe === "withdrawn" ? "is no longer in" : "changed in";
      keptBlocked.push(`Your chosen ${label} ${why} the recipe catalog. Choose that meal again before planning this period.`);
    } else if (recipe.eligibility.status !== "eligible") {
      keptBlocked.push(`Your chosen ${label} no longer fits your food rules. Choose another recipe for that meal first.`);
    } else {
      kept.push({localDate: row.local_date, slotId: row.slot_id, recipe, servingFraction: Number(row.serving_fraction),
        selectionId: String(row.id), ...(row.occasion ? { occasion: row.occasion } : {}),
        ...(row.coverageKey ? { coverageKey: row.coverageKey } : {}),});
      keptKept.push(`Keeps your chosen ${label}.`);
    }
  }
  const keptById = new Map(keptRows.map((row) => [String(row.id), row]));
  const pins = (existing?.lines ?? []).filter((l) => l.pinned && l.identity).map((l) => l.identity!);
  const preview = planShoppingPeriod({period, slots, kept, candidates: catalog.candidates,
    ...(input.excludeRecipeIds?.length ? { excludeRecipeIds: input.excludeRecipeIds } : {}),
    ...(catalog.taste ? { taste: catalog.taste } : {}),
    basket: input.basket, pins, aggregate: { pantry, existingLines: existing?.lines, identityFor: ingredientIdentity },
    existingPurchaseWindows: existing?.purchaseWindows,});
  const { lines: proposedLines, retained } = preserveEditedLines(existing?.lines ?? [], preview.shopping.lines);
  const slotOccasion = new Map(slots.map((r) => [slotKey(r), r.occasion]));
  const blockingIssues = [...blockedEdits, ...keptBlocked,
    ...preview.unfilledSlots.map((slot) => unfilledLine(slot, slotOccasion.get(slotKey(slot)))),
    ...(period.lockMode !== "none" && preview.proposedAdditions.length ? ["The locked basket would need additional ingredients."] : []),];
  const unsupportedPolicy = await unsupportedPolicyForAccept(client, userId);
  if (unsupportedPolicy) blockingIssues.push(unsupportedPolicy);
  const informationalIssues = [
    ...(from > period.startDate ? [`This plan starts on ${from}, because the days before it have passed.`] : []),
    ...boughtButShort(existing?.lines ?? [], preview, from),
    ...keptKept, ...describeFallbacks(confirmFallbacks(fallbacks, new Set(preview.choices.map(slotKey)))),
    ...preview.shopping.issues, ...preview.shopping.price.unknownReasons, ...preview.compromise,
    ...retained.map((line) => `${line.name} will remain on your list as a manual item because it has a bought mark, pin or note.`),];
  const choices = await Promise.all(preview.choices.map(async (row) => {
    const keptRow = row.keptSelectionId ? keptById.get(row.keptSelectionId) : undefined;
    const selection = keptRow ? { revision: Number(keptRow.plan_revision), activeSelectionId: String(keptRow.id) }
      : await planSelection(client, userId, row.localDate, row.slotId);
    return {...choice(row.recipe as RecipeCandidate, row.localDate, row.slotId, selection.revision, row.servingFraction,
        baseline(days.get(row.localDate) ?? null, row.slotId), selection.activeSelectionId),
      ...(keptRow ? { keptSelectionId: String(keptRow.id) } : {}), ...(row.dinerKey ? { dinerKey: row.dinerKey } : {}),
      batchId: row.batchId, servingsConsumed: row.servingsConsumed, preparedOn: row.preparedOn,
      reuseLimitDays: row.reuseLimitDays, storageGuidance: row.storageGuidance,};
  }));
  for (const row of choices) {
    if (!row.approximateFitAvailable) blockingIssues.push(`${row.recipeName} has incomplete nutrition for ${row.localDate}.`);
  }
  const authority = {targetRevisionId: profile.id, targetRevision: profile.rev, rulesFingerprint: catalog.rulesFingerprint,
    stateRevision: startRev, periodRevision: existing?.period.revision ?? null,
    pantryFingerprint: JSON.stringify(pantry.map((r) => [r.id, r.revision])),
    listFingerprint: JSON.stringify((existing?.lines ?? []).map((r) => [r.id, r.revision])),};
  const proof = {authorityDate: from, authority, periodId: existing?.period.id ?? null,
    periodRevision: existing?.period.revision ?? null, period, basket: input.basket, choices, lines: proposedLines,
    replenishment: preview.replenishment, blockingIssues,};
  const previewId = await storePreview(userId, "shopping", proof, startRev, await proofExpiry(client, userId));
  const wire: ShoppingPreviewResult = {previewId, period, choices: choices.map(({ dinerKey: _dinerKey, ...row }, i) => ({
      ...row, id: row.keptSelectionId ?? "", planRevision: row.expectedPlanRevision,
      proteinGapGrams: preview.choices[i]?.proteinGapGrams ?? null,})),
    lines: proposedLines, informationalIssues, blockingIssues, authority,
    windows: preview.windows, replenishment: preview.replenishment.filter((r) => r.window.endDate >= from), unmetPins: preview.unmetPins,
    unfilledSlots: preview.unfilledSlots, proposedAdditions: preview.proposedAdditions, compromise: preview.compromise,
    price: preview.shopping.price,};
  return withPreviewPrice(client, userId, wire, existing?.readComplete ?? true);
}
/** Re-judges preview recipes under current rules since avoid-by-name edits do not move SQL clocks. */
async function recheckRules(client: SupabaseClient, userId: string, proof: unknown): Promise<void> {
  const { authorityDate, choices } = proof as {
    authorityDate?: string; choices?: { recipeRevisionId: string; ingredientSnapshot?: unknown[] }[];
  };
  if (!choices?.length) return;
  const marks = await acceptedSelectionRuleMarks(client, userId,
    choices.map((row, at) => ({ id: String(at), recipeRevisionId: row.recipeRevisionId, ingredientSnapshot: row.ingredientSnapshot })),
    authorityDate ? day(authorityDate) : undefined);
  const refused = [...marks.values()].find((mark) => mark !== null);
  if (!refused) return;
  if (!marks.preferenceFlags) throw new HttpError(503, "recipe_policy_unavailable", refused.reason);
  throw new HttpError(409, "stale_preview", "Your food rules changed. Preview again.");
}
/** Accepts a stored preview; retries with the same requestId replay the result until the 7-day retention purge. */
export async function acceptPreview(
  client: SupabaseClient, userId: string, previewId: string, requestId: string, acceptApproximate: boolean,
): Promise<{
  period: ShoppingPeriod | null; lines: ShoppingLine[];
  purchaseWindows: ShoppingPurchaseWindow[]; selections: AcceptedRecipeSelection[];
}> {
  const stored = await must(client.from("recipe_plan_previews").select("kind,proof,accepted_request_id")
    .eq("id", previewId).eq("user_id", userId).maybeSingle());
  if (!stored) throw notFoundPreview();
  if (!stored.accepted_request_id) await recheckRules(client, userId, stored.proof);
  const data = (await must(client.rpc("recipe_accept_preview", {
    p_preview_id: previewId, p_request_id: requestId, p_accept_approximate: acceptApproximate,
  }))) as { periodId: string | null; selections: Record<string, unknown>[] };
  const period = data.periodId ? await getPeriod(client, userId, data.periodId) : null;
  if (period && !period.readComplete) throw partialList();
  const selections: AcceptedRecipeSelection[] = data.selections.map((row) => ({
    id: String(row.id), localDate: String(row.local_date), slotId: String(row.slot_id),
    recipeId: String(row.recipe_id), recipeRevisionId: String(row.recipe_revision_id),
    recipeName: String(row.recipe_name), servingFraction: Number(row.serving_fraction),
    ingredientSnapshot: row.ingredient_snapshot as AcceptedRecipeSelection["ingredientSnapshot"],
    nutritionSnapshot: row.nutrition_snapshot as AcceptedRecipeSelection["nutritionSnapshot"],
    exactFitAvailable: Boolean(row.exact_fit_available), approximateFitAvailable: Boolean(row.approximate_fit_available),
    evidenceIssues: row.evidence_issues as AcceptedRecipeSelection["evidenceIssues"],
    planRevision: Number(row.plan_revision), baselineSwap: row.baseline_swap ?? null,
    baselineOverride: row.baseline_override ?? null, acceptedAt: String(row.accepted_at),
    batchId: row.batch_id as string | null, preparedOn: row.prepared_on as string | undefined,
    reuseLimitDays: row.reuse_limit_days as 3 | undefined, storageGuidance: row.storage_guidance as string | undefined,}));
  return { period: period?.period ?? null, lines: period?.lines ?? [], purchaseWindows: period?.purchaseWindows ?? [], selections };
}
