/** Propose pipeline: flag -> media fetch/strip -> claim/caps -> model -> ground -> policy. Never writes log_entries. */
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { inputHashFor, installedGenai, MODELS, type Media } from "@/lib/ai/adapter";
import { writeBlockedCall } from "@/lib/ai/call-ledger";
import { captureOpenRouterReady, PURPOSE_BY_METHOD, runCapture as runCaptureImpl } from "@/lib/ai/capture";
import { assertGeminiAttested } from "@/lib/ai/attestation";
import { byModel } from "@/lib/provenance";
import { capturePayload } from "@/lib/ai/gemini-payloads";
import { captureOpenRouterPayload, openRouterCapturePurpose } from "@/lib/ai/openrouter-payloads";
import type { CaptureItem, CaptureItems, CapturePurpose, LabelNutrients } from "@/lib/ai/schemas";
import { capState, hardCap, softCap, type CapState } from "@/lib/ai/spend";
import { isMethodEnabled } from "@/lib/capture/flags";
import { withoutCutWords } from "@/lib/capture/photo-names";
import { doubtDraft } from "@/lib/capture/unchecked";
import { pickCandidate, topAlternatives, type ScoredHit } from "@/lib/capture/grounding";
import { allergenTagsFromIngredients, buildDraft, type GroundedItem } from "@/lib/capture/propose";
import { gramsFor, matchPortion, parseAmount, type CapturePortion } from "@/lib/capture/quantity";
import { knownZone } from "@/lib/capture/draft-eaten-at";
import type { DraftItem, ProposeRequest, ProposeResponse } from "@/lib/capture/types";
import { stripImageMetadata, UnparseableImage } from "@/lib/media/strip-metadata";
import { validateAudio, validateImage } from "@/lib/media/validate";
import { isPackagedCatalogSource } from "@/lib/catalog/category-map";
import { completenessText, statedTags } from "@/lib/foods/catalog-ingredients";
import { textTags } from "@/lib/server/log-label-food";
import { allergenRule, deriveEvidence, labelEvidence, labelFindings, mergeStoredEvidence, namedAllergenHints, withCrustaceanAllowance,
  type AllergenFinding, type StoredAllergenEvidence } from "@/lib/policy/allergens";
import type { ConstraintProfile, PolicyVerdict } from "@/lib/policy/constraints";
import { facetRulesFor } from "@/lib/policy/facet-rules";
import { pregnancyTunaFinding } from "@/lib/policy/pregnancy-tuna";
import { normalizeFoodName } from "@/lib/policy/profiles/food-preference-rule";
import { readAllergenChecks, readAllergenEvidence } from "@/lib/server/allergen-evidence";
import { ACCOUNT_DAY_LAST_RESORT_ZONE, readAccountZone, resolveAccountDay } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { claimOrReopen, releaseClaim, storeDraft, type ClaimKey, type KeptDraft } from "@/lib/server/capture-claim";
import { adviseDraftFoodRoles } from "@/lib/server/food-role-advice";
import type { MealComponentRoleAdvice } from "@/lib/coach/role-advice";
import { searchFoods as searchFoodsImpl } from "@/lib/server/catalog";
import { draftIdFromPath, fetchOwnedObject as fetchOwnedObjectImpl } from "@/lib/server/media";
import { fetchAllRows } from "@/lib/server/paged-read";
import { judgeFood, readVerdictProfile, type VerdictProfile } from "@/lib/server/policy-profile";
import { mintCatalogFoodRef } from "@/lib/server/query-helpers";
import { sameFacts, verdictStamp, type VerdictStamp } from "@/lib/server/rules-clock";

export const MAX_CAPTURE_PHOTO_BYTES = 2.5 * 1024 * 1024;
export class DuplicateRequest extends HttpError {
  /** `entryId`: the meal this input was saved as, for "I had it again". */
  constructor(public aiCallId: string | null = null, public entryId?: string) {
    super(409, "duplicate_request", entryId ? "You logged this a few minutes ago." : "That capture is already open. Check the draft you have.");
  }
}
export type CaptureDeps = {
  runCapture?: typeof runCaptureImpl; searchFoods?: typeof searchFoodsImpl;
  fetchOwnedObject?: typeof fetchOwnedObjectImpl;
  adviseRoles?: (foodRefIds: (string | null)[]) => Promise<Map<string, MealComponentRoleAdvice>>;
};
type GroundResult = {
  grounded: GroundedItem; verdict: PolicyVerdict;
  storedEvidence: Record<string, StoredAllergenEvidence>; checkedAllergens: string[];
  allergenTags: string[] | null; ingredientsUnread?: true;
};
type CapRead = { usedToday: number; soft: number; hard: number; state: CapState };
const mediaPathOf = (req: ProposeRequest): string | null => (req.method === "text" ? null : req.mediaPath);

async function loadMedia(
  admin: SupabaseClient, userId: string, req: ProposeRequest, fetchOwned: typeof fetchOwnedObjectImpl,
): Promise<Media | null> {
  const path = mediaPathOf(req);
  if (path === null) return null;
  const { data, error } = await admin.from("media_objects").select("path, user_id, deleted_at").eq("path", path).maybeSingle();
  if (error) { console.error("media_objects read failed", { path, error }); throw new HttpError(503, "provider_unavailable", "Capture is unavailable right now."); }
  const row = data as { user_id: string; deleted_at: string | null } | null;
  if (!row || row.user_id !== userId || row.deleted_at !== null) throw new HttpError(403, "media_not_owned", "That file is not yours.");
  const object = await fetchOwned(admin, userId, path);
  const check = req.method === "voice" ? validateAudio(object.bytes, object.mimeType) : validateImage(object.bytes, object.mimeType);
  if (!check.ok) throw new HttpError(415, "unsupported_media", check.reason);
  if (req.method === "voice") return { bytes: object.bytes, mimeType: object.mimeType };
  if (object.bytes.byteLength > MAX_CAPTURE_PHOTO_BYTES) throw new HttpError(413, "too_large", "That photo is too large. Try taking it again.");
  try { return { bytes: stripImageMetadata(object.bytes, object.mimeType as "image/jpeg" | "image/png"), mimeType: object.mimeType }; }
  catch (e) { if (!(e instanceof UnparseableImage)) throw e; throw new HttpError(415, "unsupported_media", "The photo could not be read."); }
}

async function portionsFor(client: SupabaseClient, revisionId: number): Promise<CapturePortion[]> {
  const { data, error } = await client.from("catalog_portions").select("id, description, gram_weight").eq("food_revision_id", revisionId);
  if (error) { console.error("catalog_portions read failed", { revisionId, error }); return []; }
  return ((data ?? []) as { id: number; description: string; gram_weight: number }[])
    .map((p) => ({ id: p.id, description: p.description, gramWeight: Number(p.gram_weight) }));
}

async function allergenTagsFor(client: SupabaseClient, revisionId: number) {
  type Row = { seq: number; name: string; raw_text: string | null; allergen_tags: string[] | null };
  let rows: Row[];
  try {
    rows = await fetchAllRows<Row>((from, to) => client.from("catalog_ingredients")
      .select("seq,name,raw_text,allergen_tags").eq("food_revision_id", revisionId).order("seq").range(from, to));
  } catch (error) {
    console.error("catalog_ingredients read failed", { revisionId, error });
    return { tags: null, ingredientsText: null, verbatim: true, names: [] as string[], unread: true as const };
  }
  if (rows.length === 0) return { tags: null, ingredientsText: null, verbatim: true, names: [] as string[] };
  const ingredientRows = rows.filter((r) => r.seq >= 1);
  const list = completenessText(ingredientRows);
  return { tags: [...rows.flatMap((r) => r.allergen_tags ?? []), ...statedTags(list)], ingredientsText: list.text,
    verbatim: list.verbatim, names: ingredientRows.map((r) => r.name).filter(Boolean) };
}

/** Uses the account's stored zone (UTC last resort), never the request zone, so callers cannot reset caps. */
async function readCaps(admin: SupabaseClient, userId: string): Promise<CapRead> {
  const { zone } = resolveAccountDay({ purpose: "capture cap", storedZone: await readAccountZone(admin, userId) });
  const used = await admin.rpc("ai_calls_today", { p_user_id: userId, p_tz: zone ?? ACCOUNT_DAY_LAST_RESORT_ZONE });
  if (used.error) { console.error("ai_calls_today failed", { userId, error: used.error }); throw new HttpError(503, "provider_unavailable", "Capture is unavailable right now."); }
  const [usedToday, soft, hard] = [Number(used.data ?? 0), softCap(), hardCap()];
  return { usedToday, soft, hard, state: capState(usedToday, soft, hard) };
}

async function resolveFoodRef(client: SupabaseClient, userId: string, catalogFoodId: number): Promise<string | null> {
  const { data, error } = await mintCatalogFoodRef(client, userId, catalogFoodId);
  if (error) { console.error("get_or_create_food_ref failed", { userId, catalogFoodId, error }); return null; }
  return data;
}

export const combineAllergenTags = (a: string[] | null, b: string[] | null): string[] | null =>
  a === null && b === null ? null : [...new Set([...(a ?? []), ...(b ?? [])])];

/** An unmatched top hit is another product: its evidence may add an allergen, never clear one. */
const hazardsOnly = (stored: Record<string, StoredAllergenEvidence>) =>
  Object.fromEntries(Object.entries(stored).filter(([, evidence]) => evidence.level === "listed"));

const profileFacets = (p: ConstraintProfile): string[] => (p.profileRules?.items ?? []).map((rule) => rule.facet);
const banned = (categories: readonly string[], p: VerdictProfile) => {
  const groups = [...p.banned_categories, ...profileFacets(p), ...facetRulesFor(p.preferenceFlags ?? []).map((rule) => rule.facet)].map((group) => group.toLowerCase().trim());
  return categories.filter((c) => groups.includes(c.toLowerCase().trim()));
};

const hasFoodRule = (p: ConstraintProfile): boolean => [p.avoid_allergens, p.banned_categories, p.avoid_food_ref_ids,
  p.conditions, p.custom_rules, p.profileIds, profileFacets(p)].some((rules) => (rules?.length ?? 0) > 0);

/** With the Avoid list not read in full, nothing says the food is off it. */
const heldForAvoid = (verdict: PolicyVerdict, avoidUnread: boolean): PolicyVerdict =>
  avoidUnread && verdict.verdict === "allowed" ? { ...verdict, verdict: "unverified" } : verdict;

/** What `named` calls present joins the findings; its word that something is absent does not. */
function withNamed(verdict: PolicyVerdict, named: PolicyVerdict | undefined, rest: PolicyVerdict = verdict): PolicyVerdict {
  const present = (named?.allergens ?? []).filter((f) => f.outcome === "present");
  const allergens = [...present, ...(rest.allergens ?? []).filter((f) => !present.some((p) => p.allergen === f.allergen))];
  return { ...verdict, allergens: allergens.length > 0 ? allergens : undefined };
}

/** A certain match is the food that search judged, so a block stays, also when no reference could be made for it. A label may
 *  answer what search left open, but not whether the food is on Avoid. */
function asStrictAsSearch(judged: PolicyVerdict, searched: PolicyVerdict | undefined, fromLabel: boolean, avoidUnread: boolean): PolicyVerdict {
  if (judged.verdict === "blocked") return withNamed(judged, searched);
  // The block of search and what it found, but never its word that something is absent: the label may not say so.
  if (searched?.verdict === "blocked") return withNamed(searched, searched, judged);
  if (judged.verdict === "unverified") return judged;
  if (searched?.verdict === "unverified" && !fromLabel) return searched;
  return heldForAvoid(judged, avoidUnread);
}

export async function groundItem(
  client: SupabaseClient, userId: string, item: CaptureItem, label: LabelNutrients | null,
  profile: VerdictProfile, searchFoods: typeof searchFoodsImpl,
): Promise<GroundResult> {
  const found = await searchFoods(client, { q: [item.brand, item.label].filter(Boolean).join(" "), limit: 25 }, userId, { profile });
  const hits = found.hits as unknown as ScoredHit[];
  const picked = pickCandidate(hits, found.queryClass);
  const alternatives: DraftItem["alternatives"] = [];
  let foodRefId: string | null = null; let portionId: number | null = null; let grams = item.grams;
  let allergenTags: string[] | null = null; let catalogIngredientsText: string | null = null;
  let catalogIngredientsVerbatim = true; let stored: Record<string, StoredAllergenEvidence> = {};
  let checked: string[] = []; let ingredientsUnread = false;

  if (picked) {
    const altHits = picked.autoResolved ? [] : topAlternatives(hits);
    const revKey = `catalog_revision:${picked.hit.revisionId}`;
    // A label prints its own serving, so no portion of a search result resizes it.
    const portionsOf = async (revisionId: number) => (label && item.grams > 0 ? [] : portionsFor(client, revisionId));
    const topPortions = portionsOf(picked.hit.revisionId);
    const [portions, ingredients, ownRef, altRefs, altPortions, evidence, checks] = await Promise.all([
      topPortions, allergenTagsFor(client, picked.hit.revisionId),
      picked.autoResolved ? resolveFoodRef(client, userId, picked.hit.catalogFoodId) : null,
      Promise.all(altHits.map((h) => resolveFoodRef(client, userId, h.catalogFoodId))),
      Promise.all(altHits.map((h) => (h.revisionId === picked.hit.revisionId ? topPortions : portionsOf(h.revisionId)))),
      readAllergenEvidence(client, [revKey]), readAllergenChecks(client, userId, [revKey]),
    ]);
    stored = evidence.get(revKey) ?? {}; checked = checks.get(revKey) ?? [];
    if (!picked.autoResolved) { stored = hazardsOnly(stored); checked = []; }
    const amount = parseAmount(`${item.qty} ${item.unit} ${item.label}`) ?? { qty: item.qty, unit: item.unit };
    const sized = (rows: CapturePortion[]) => gramsFor(amount.qty, amount.unit, rows) ?? item.grams;
    grams = sized(portions); portionId = matchPortion(amount.unit, portions)?.id ?? null;
    // A label is judged by its own text, so what the catalog's text names has to go with the tags.
    const avoided = withCrustaceanAllowance(profile.avoid_allergens);
    const textHints = label ? namedAllergenHints(ingredients.ingredientsText, avoided).filter((k) => avoided.includes(k)) : [];
    const nameHints = namedAllergenHints(ingredients.names.join(", "), profile.avoid_allergens);
    allergenTags = ingredients.tags === null ? null : combineAllergenTags(ingredients.tags, [...nameHints, ...textHints]);
    catalogIngredientsText = ingredients.ingredientsText; catalogIngredientsVerbatim = ingredients.verbatim;
    ingredientsUnread = ingredients.unread === true; foodRefId = ownRef;
    altHits.forEach((h, i) => {
      if (altRefs[i]) alternatives.push({
        foodRefId: altRefs[i]!, catalogFoodRevisionId: h.revisionId, label: h.description,
        score: h.score, grams: sized(altPortions[i]), // A label clears nothing about another food, but a block on it stays with the pick.
        ...(h.policy && (!label || h.policy.verdict === "blocked") ? { policy: h.policy } : {}),
      });
    });
  }
  // Until a match is certain, the top hit is another product. What it names may add a mark; nothing about it clears one.
  const [top, other] = [found.hits[0], !picked?.autoResolved], topCategories = top?.policyCategories ?? null;
  const ruled = hasFoodRule(profile), risky = other && topCategories ? banned(topCategories, profile) : [];
  const mergedAllergenTags = label ? combineAllergenTags(allergenTagsFromIngredients(label.ingredientsText), allergenTags) : allergenTags;
  const own = judgeFood(profile, {
    foodRefId, foodName: label ? label.name : other && top ? `${top.description}, ${item.label}` : top?.description ?? item.label, allergenTags: mergedAllergenTags,
    ...(label
      ? { allergenEvidence: mergeStoredEvidence(labelEvidence(withCrustaceanAllowance(profile.avoid_allergens), label.ingredientsText), stored),
        ingredientsText: label.ingredientsText ?? null, checkedAllergens: checked }
      : { allergenEvidence: stored, checkedAllergens: checked, ingredientsText: catalogIngredientsText, ingredientsTextIsLabel: catalogIngredientsVerbatim && !other }),
    category: other ? (risky.length > 0 ? risky : null) : topCategories, ...(topCategories ? { rowRead: true as const } : {}),
    onEatsList: !(other && ruled) && top?.prefStatus === "eats", // A lower hit of the same name is the same food to the person, so its Avoid mark counts too.
    onAvoidList: found.hits.some((h) => h.prefStatus === "avoid" && top !== undefined
      && normalizeFoodName(h.description) === normalizeFoodName(top.description)),
    foodBrand: label?.brand ?? item.brand ?? top?.brand ?? null,
    packaged: label !== null || other || isPackagedCatalogSource(top?.source),
  });
  const avoidUnread = found.avoidUnread === true;
  // The top hit's name can hide what the person's own words say, so those are read alone too. Only a block is taken.
  const words = other && !label && own.verdict !== "blocked" ? judgeFood(profile, {
    foodRefId: null, foodName: [item.brand, item.label].filter(Boolean).join(" "), allergenTags: null, allergenEvidence: {},
    checkedAllergens: [], ingredientsText: null, category: null, ...(topCategories ? { rowRead: true as const } : {}),
    onEatsList: false, onAvoidList: false, foodBrand: item.brand ?? null, packaged: true,
  }) : null;
  const judged = words?.verdict === "blocked" ? withNamed(words, words, own) : other ? heldForAvoid(own, avoidUnread) : asStrictAsSearch(own, top?.policy, label !== null, avoidUnread);
  // The label card reads these tags. What only the verdict found is added while a save has room: it takes 30.
  const listed = labelFoodOf(label, profile, stored, checked, mergedAllergenTags)?.allergenTags ?? [];
  const present = label ? (judged.allergens ?? []).filter((f) => f.outcome === "present" && !listed.includes(f.allergen))
    .map((f) => f.allergen).slice(0, Math.max(0, 30 - listed.length)) : [];
  return {
    grounded: { foodRefId, catalogFoodRevisionId: foodRefId && picked ? picked.hit.revisionId : null,
      grams, portionId, alternatives, autoResolved: picked?.autoResolved ?? false },
    verdict: ingredientsUnread || (other && ruled && !label && judged.verdict === "allowed") ? withUnreadIngredients(judged, checked) : judged,
    storedEvidence: stored, checkedAllergens: checked,
    allergenTags: present.length > 0 ? combineAllergenTags(mergedAllergenTags, present) : mergedAllergenTags,
    ...(ingredientsUnread ? { ingredientsUnread: true } : {}),
  };
}

function uncleared<F extends Pick<AllergenFinding, "allergen" | "outcome" | "text">>(findings: readonly F[], userChecked: readonly string[]): F[] {
  return findings.map((f) => f.outcome === "present" || userChecked.includes(f.allergen) ? f
    : { ...f, outcome: "unknown", text: `Check the label for ${allergenRule(f.allergen).label}`,
      ...("checkable" in f ? { checkable: true } : {}) });
}
export function withUnreadIngredients(verdict: PolicyVerdict, userChecked: readonly string[]): PolicyVerdict {
  const allergens = verdict.allergens && uncleared(verdict.allergens, userChecked);
  return { ...verdict, ...(allergens ? { allergens } : {}), verdict: verdict.verdict === "allowed" ? "unverified" : verdict.verdict };
}

function ungroundable(item: CaptureItem, error: unknown): GroundResult {
  console.error("grounding failed for one item", { label: item.label,
    error: error instanceof Error ? { name: error.name, message: error.message.slice(0, 300) } : { name: "UnknownError", message: "non-Error rejection" } });
  return { grounded: { foodRefId: null, catalogFoodRevisionId: null, grams: item.grams, portionId: null, alternatives: [], autoResolved: false },
    verdict: { verdict: "unverified" }, storedEvidence: {}, checkedAllergens: [], allergenTags: null };
}

/** A commit takes 30 tags and reads the text again, so only tags it will find there may be left out. */
function withinCommitLimit(tags: string[], text: string | null | undefined): string[] {
  const again = new Set(textTags(text));
  let over = tags.length - 30;
  return tags.filter((tag) => !(over > 0 && again.has(tag) && over--));
}

export function labelFoodOf(
  label: LabelNutrients | null, profile: ConstraintProfile,
  revisionEvidence?: Readonly<Record<string, StoredAllergenEvidence>>,
  checkedAllergens?: readonly string[], allergenTags?: readonly string[] | null, ingredientsUnread = false,
): ProposeResponse["labelFood"] | undefined {
  if (!label) return undefined;
  // The draft's verdict reads the name too, so the card must not say "No peanut listed" about a "Peanut bar".
  const named = withCrustaceanAllowance(profile.avoid_allergens)
    .filter((k) => deriveEvidence(k, { foodName: label.name, ingredientsText: null, labelComplete: false }).level === "listed");
  const found = labelFindings(profile.avoid_allergens, label.ingredientsText, revisionEvidence, checkedAllergens, [...allergenTags ?? [], ...named])
    .map(({ allergen, outcome, text }) => ({ allergen, outcome, text }));
  const warnings = ingredientsUnread ? uncleared(found, checkedAllergens ?? []) : found;
  const tuna = pregnancyTunaFinding({ conditions: profile.conditions, profileIds: profile.profileIds,
    ingredientsText: label.ingredientsText, foodName: label.name });
  // The saved food is judged from these tags later, so an allergen the draft found in the catalog goes with it.
  const present = found.filter((f) => f.outcome === "present").map((f) => f.allergen);
  const allWarnings = tuna ? [...warnings, { allergen: tuna.allergen, outcome: tuna.outcome, text: tuna.text }] : warnings;
  return {
    name: label.name, ...(label.brand ? { brand: label.brand } : {}), per100g: label.per100g,
    ...(label.ingredientsText ? { ingredientsText: label.ingredientsText } : {}),
    allergenTags: withinCommitLimit(combineAllergenTags(allergenTagsFromIngredients(label.ingredientsText), present) ?? [], label.ingredientsText),
    ...(allWarnings.length > 0 ? { allergenWarnings: allWarnings } : {}),
  };
}

/** The food rules could not be shown to be the ones these foods were judged under: nothing is cleared. */
const unproven = (r: GroundResult): GroundResult => {
  const held = (verdict: PolicyVerdict) => withUnreadIngredients(verdict, r.checkedAllergens);
  return { ...r, verdict: held(r.verdict), ingredientsUnread: true,
    grounded: { ...r.grounded, alternatives: r.grounded.alternatives.map((a) => (a.policy ? { ...a, policy: held(a.policy) } : a)) } };
};

export async function proposeDraft(
  client: SupabaseClient, admin: SupabaseClient, userId: string, req: ProposeRequest, deps: CaptureDeps = {},
): Promise<ProposeResponse> {
  if (!isMethodEnabled(req.method)) throw new HttpError(404, "method_disabled", "That way of logging is not switched on.");
  if (knownZone(req.tz) === null) throw new HttpError(400, "bad_request", "That time zone is not recognised.");
  const purpose = PURPOSE_BY_METHOD[req.method];
  assertGeminiAttested();
  const media = await loadMedia(admin, userId, req, deps.fetchOwnedObject ?? fetchOwnedObjectImpl);
  const text = req.method === "text" ? req.text : undefined;
  const payload = capturePayload(purpose, { text, slot: req.slot, localDate: req.localDate }, media ?? undefined);
  const inputHash = inputHashFor(payload.parts, payload.media);
  const capsRead = readCaps(admin, userId); capsRead.catch(() => undefined);
  const key: ClaimKey = { userId, purpose, inputHash };
  const stamp = verdictStamp(client, userId);
  const claim = await claimOrReopen(client, admin, key, stamp.then((s) => s?.rulesVersion ?? null), req.again);
  if (claim.kind === "ready") return draftOfToday(client, userId, req.method, deps, purpose, claim, stamp);
  if (claim.kind === "saved") throw new DuplicateRequest(null, claim.entryId);
  if (claim.kind === "running") throw new DuplicateRequest();
  const claimId = claim.kind === "claimed" ? claim.claimId : null;
  try {
    const { response, judgedUnder, read } = await proposeClaimed(client, admin, userId, req, deps, { purpose, media, text, payload, inputHash, capsRead, stamp });
    // A draft that never settled says not verified. It keeps the first version read, so a repeat cannot open a second one.
    if (claimId) await storeDraft(admin, key, claimId, response, judgedUnder, read);
    return response;
  } catch (error) { if (claimId) await releaseClaim(admin, key, claimId); throw error; }
}

async function proposeClaimed(
  client: SupabaseClient, admin: SupabaseClient, userId: string, req: ProposeRequest, deps: CaptureDeps,
  c: { purpose: CapturePurpose; media: Media | null; text: string | undefined;
    payload: ReturnType<typeof capturePayload>; inputHash: string; capsRead: Promise<CapRead>; stamp: Promise<VerdictStamp | null> },
): Promise<Judged & { read: ModelRead }> {
  const { purpose, media, text, payload, inputHash } = c;
  const caps = await c.capsRead;
  if (caps.state === "blocked") {
    await writeBlockedCall(admin, { userId, purpose, provider: "google", model: MODELS[purpose],
      sdkVersion: installedGenai().version, inputHash, error: `daily cap ${caps.hard} reached` });
    throw new HttpError(429, "spend_cap", "That is today's capture limit. Search still works.");
  }
  await readVerdictProfile(client, userId);
  const twin = openRouterCapturePurpose(purpose);
  const openRouterPayload = twin && captureOpenRouterReady()
    ? captureOpenRouterPayload(twin, { text, slot: req.slot, localDate: req.localDate }, media ?? undefined) : undefined;
  const captureCtx = !openRouterPayload ? { userId, admin }
    : purpose === "voiceToItems" ? { userId, admin, openRouterFallback: openRouterPayload, inputHash }
    : { userId, admin, openRouter: openRouterPayload, inputHash };
  const modelStarted = Date.now();
  const output = await (deps.runCapture ?? runCaptureImpl)(payload, captureCtx);
  const modelMs = Date.now() - modelStarted, read = output as ModelRead, path = mediaPathOf(req);
  if ((read as Partial<LabelNutrients>).labelReadable === false) throw new HttpError(422, "schema_invalid", "The model returned a shape we do not accept.");
  return { read, ...await judgeRead(client, userId, req.method, deps, {
    purpose, read, stamp: c.stamp, draftId: path ? (draftIdFromPath(path) ?? randomUUID()) : randomUUID(), modelMs,
    spend: { usedToday: caps.usedToday, softCap: caps.soft },
    notes: caps.state === "warn" ? ["You’ve logged a lot today. A few more and quick logging pauses until tomorrow; you can still add foods by hand."] : [],
  }) };
}

type ModelRead = CaptureItems | LabelNutrients;
type Judged = { response: ProposeResponse; judgedUnder: VerdictStamp | null };

/** A kept draft whose food evidence or code moved on is judged again from what the model read. It stays the same draft, so one
 *  meal cannot be saved twice. What cannot be judged again is not verified. */
async function draftOfToday(
  client: SupabaseClient, userId: string, method: ProposeRequest["method"], deps: CaptureDeps, purpose: CapturePurpose,
  { draft, facts, read }: KeptDraft, stamp: Promise<VerdictStamp | null>,
): Promise<ProposeResponse> {
  const now = await stamp;
  if (now && sameFacts(facts, now)) return draft;
  if (!read) return doubtDraft(draft);
  try {
    const { response } = await judgeRead(client, userId, method, deps, { purpose, read: read as ModelRead, stamp,
      draftId: draft.draftId, spend: draft.spend, notes: [], modelMs: draft.timings?.model ?? 0, kept: true });
    return { ...response, notes: draft.notes };
  } catch (error) { console.error("kept draft could not be judged again", { userId, error }); return doubtDraft(draft); }
}

async function judgeRead(
  client: SupabaseClient, userId: string, method: ProposeRequest["method"], deps: CaptureDeps,
  c: Pick<ProposeResponse, "draftId" | "spend" | "notes"> & { purpose: CapturePurpose; read: ModelRead; stamp: Promise<VerdictStamp | null>; modelMs: number; kept?: true },
): Promise<Judged> {
  const { purpose } = c, label = purpose === "labelToNutrients" ? (c.read as LabelNutrients) : null;
  const read: CaptureItems = !label ? c.read as CaptureItems : {
    items: [{ label: label.name, grams: label.servingGrams, qty: 1, unit: "whole", confidence: 0.9, ...(label.brand ? { brand: label.brand } : {}) }],
    notes: [],
  };
  const parsed = purpose === "photoToItems" ? withoutCutWords(read) : read;
  const groundStarted = Date.now();
  const searchFoods = deps.searchFoods ?? searchFoodsImpl;
  const judge = async () => {
    const profile = await readVerdictProfile(client, userId);
    return { profile, results: await Promise.all(parsed.items.map((item) =>
      groundItem(client, userId, item, label, profile, searchFoods).catch((e: unknown) => {
        if (c.kept) throw e; // the kept draft still has its match
        return ungroundable(item, e);
      }))) };
  };
  let judged = await judge(), stamp = await c.stamp, settled = false;
  // A rule saved while the foods were judged: judge them again under it. The number of turns is only a stop.
  for (let turn = 0; ; turn += 1) {
    const now = await verdictStamp(client, userId);
    if (now?.rulesVersion === stamp?.rulesVersion) { settled = now !== null; break; }
    if (turn === 3) break;
    stamp = now; judged = await judge();
  }
  const { profile } = judged, results = settled ? judged.results : judged.results.map(unproven);
  const groundMs = Date.now() - groundStarted;
  const labelFood = labelFoodOf(label, profile, results[0]?.storedEvidence,
    results[0]?.checkedAllergens, results[0]?.allergenTags, results[0]?.ingredientsUnread === true);
  const { deterministicSanity } = await import("@/lib/log/sanity");
  const draft = buildDraft(parsed, results.map((r) => r.grounded), results.map((r) => r.verdict), {
    draftId: c.draftId, method, spend: c.spend, notes: c.notes,
    timings: { model: c.modelMs, ground: groundMs }, ...(labelFood ? { labelFood } : {}),
  }, deterministicSanity);
  const advice = await (deps.adviseRoles ?? ((ids) => adviseDraftFoodRoles(client, userId, ids)))(
    draft.items.map((item) => item.foodRefId)).catch(() => new Map<string, MealComponentRoleAdvice>());
  const items = advice.size === 0 ? draft.items : draft.items.map((item) => {
    const roleAdvice = item.foodRefId ? advice.get(item.foodRefId) : undefined;
    return roleAdvice ? { ...item, roleAdvice } : item;
  });
  return { response: { ...draft, items, provenance: byModel(purpose) }, judgedUnder: settled ? stamp : await c.stamp };
}
