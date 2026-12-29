/** Single log-entry writer; commit and sync share apply_sync_op with deterministic op_id replays. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { issuesFrom, logCommitRequestSchema, opIdFor, unknownMassRefIssues } from "@/lib/log/contract";
import type { LogCommitFailure, LogCommitRequest, LogCommitResponse } from "@/lib/log/contract";
import type { Snapshot } from "@/lib/nutrients/snapshot";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { profileRuleFacets } from "@/lib/policy/profiles/account-rules";
import { markDraftSaved, savedDraftEntry } from "@/lib/server/capture-claim";
import { dayTotals } from "@/lib/server/day-totals";
import { commitLabelFood, LABEL_FOOD_PLACEHOLDER_REF, labelFoodOrFailure, type LabelFoodInput } from "@/lib/server/log-label-food";
import { evidenceForItems } from "@/lib/server/log-evidence";
import { recordFingerprint } from "@/lib/server/log-duplicates";
import { partialRecipeItems } from "@/lib/server/log-recipe-coverage";
import { stampLogOccasionsSafely } from "@/lib/server/log-occasion";
import { strippedThumbnail } from "@/lib/server/log-thumbnail";
import { errName, queryData, queryRows } from "@/lib/server/log-shared";
import { deleteMedia, draftIdFromPath, MEDIA_BUCKET, ownedObjectKey } from "@/lib/server/media";
import { loadSuggestionEvidence } from "@/lib/coach/suggest-policy";
import { logCommitPolicyIssues, RULES_UNREADABLE_MESSAGE } from "@/lib/coach/log-policy";
import { normalizePreferenceFlags, type PreferenceFlag } from "@/lib/profile/onboarding-state";
import { getProfile } from "@/lib/server/constraints";
import { readPolicyProfile } from "@/lib/server/policy-profile";

type OpResult = { status: string; rev?: number; current_rev?: number; current?: Record<string, unknown>; deleted_at?: string };
const THUMBNAIL_MAX_BYTES = 256 * 1024;
const PROFILE_RULES_UNREADABLE = "unverified:profile_rules:Your account's food rules could not be checked.";

async function unknownRefIssues(client: SupabaseClient, req: LogCommitRequest, label = false) {
  const named = (id: string) => !(label && id === LABEL_FOOD_PLACEHOLDER_REF);
  const ids = [...new Set(req.items.map((i) => i.food_ref_id).filter(named))];
  const kinds = new Map((await queryRows<{ id: string; kind?: string }>(client.from("food_refs").select("id, kind").in("id", ids)))
    .map((r) => [r.id, r.kind]));
  return [
    ...req.items.map((item, index) => ({ item, index })).filter(({ item }) => named(item.food_ref_id) && !kinds.has(item.food_ref_id))
      .map(({ index }) => ({ path: `items.${index}.food_ref_id`, message: "unknown food_ref_id" })),
    // Pass "user" for already-flagged unknown refs so null-mass validation does not report them twice.
    ...unknownMassRefIssues(req.items, (id) => (kinds.has(id) ? kinds.get(id) ?? "unknown" : "user")),
  ];
}
async function staleRevision(client: SupabaseClient, req: LogCommitRequest) {
  const pinned = req.items.filter((i) => i.food_revision_id != null);
  if (!pinned.length) return null;
  const rows = await queryRows<{ id: number; is_active?: boolean }>(
    client.from("catalog_food_revisions").select("id, is_active").in("id", pinned.map((i) => i.food_revision_id as number)));
  const active = new Set(rows.filter((r) => r.is_active).map((r) => r.id));
  const bad = pinned.find((i) => !active.has(i.food_revision_id as number));
  return bad ? { status: "stale_revision" as const, food_ref_id: bad.food_ref_id, revision_id: bad.food_revision_id as number } : null;
}
const opFor = (req: LogCommitRequest) => ({
  op_id: opIdFor(req.entry_id, req.base_rev), entity: "log_entries", entity_id: req.entry_id.toLowerCase(),
  kind: req.base_rev === undefined ? "create" : "update", base_rev: req.base_rev ?? null, client_ts: new Date().toISOString(),
  payload: {
    ...(req.title !== undefined ? { title: req.title } : {}), note: req.note ?? null, media_ref: null,
    eaten_at: req.eaten_at, tz: req.tz, local_date: req.local_date, slot: req.slot, method: req.method,
    items: req.items.map((i) => ({ id: i.id, seq: i.seq, qty: i.qty, unit: i.unit, food_ref_id: i.food_ref_id, grams: i.grams,
      snapshot: null, ...(i.grams === null ? { per_unit: i.per_unit ?? null } : {}), // SQL multiplies per_unit by qty for null mass.
      food_revision_id: i.food_revision_id ?? null, portion_id: i.portion_id ?? null,
      was_edited: i.was_edited ?? false, confidence: i.confidence ?? null })),
  },
});
/** Return every editable column so the client mirrors stored items verbatim on the next POST. */
async function storedItems(client: SupabaseClient, entryId: string) {
  const rows = await queryRows<Record<string, unknown>>(client.from("log_items")
    .select("id, entry_id, seq, food_ref_id, qty, unit, grams, portion_id, food_revision_id, was_edited, confidence, snapshot, nutrition_partial")
    .eq("entry_id", entryId).order("seq", { ascending: true }));
  return rows.map((r) => ({ id: r.id as string, entry_id: r.entry_id as string, seq: Number(r.seq), food_ref_id: r.food_ref_id as string,
    qty: Number(r.qty), unit: r.unit as string, grams: r.grams === null || r.grams === undefined ? null : Number(r.grams), // Keep null (Number(null) is 0).
    portion_id: (r.portion_id ?? null) as number | null, food_revision_id: (r.food_revision_id ?? null) as number | null, was_edited: Boolean(r.was_edited),
    confidence: (r.confidence ?? null) as number | null, snapshot: (r.snapshot ?? {}) as Snapshot,
    nutrition_partial: typeof r.nutrition_partial === "boolean" ? r.nutrition_partial : null }));
}
async function ok(client: SupabaseClient, userId: string, req: LogCommitRequest, rev: number): Promise<LogCommitResponse> {
  const items = await storedItems(client, req.entry_id);
  const partial = await partialRecipeItems(client, items, userId);
  return { status: "ok", entry_id: req.entry_id, rev, items, totals: await dayTotals(client, userId, req.local_date),
    ...(partial.marks.length ? { partial_nutrition: partial.marks } : {}), ...(partial.unchecked ? { nutrition_unchecked: true as const } : {}) };
}
/** Best-effort removal of draft media derived from draft_id; linked thumbnails are separate objects. */
async function deleteCommittedMedia(admin: SupabaseClient, userId: string, entryId: string, draftId?: string) {
  if (!draftId) return;
  try {
    const byDraft = await admin.from("media_objects").select("path").eq("user_id", userId).like("path", `${MEDIA_BUCKET}/${userId}/${draftId}.%`);
    if (byDraft.error) console.error("media_objects lookup by draft_id failed", { entry_id: entryId, draft_id: draftId, error: byDraft.error });
    for (const row of (byDraft.data ?? []) as { path: string }[]) {
      try { await deleteMedia(admin, row.path); } catch { /* logged by deleteMedia */ }
    }
  } catch (e) { console.error("media delete after commit failed", { entry_id: entryId, error: e }); }
}
/** Best-effort link of a stripped, unlinked, thumbnail-sized copy owned by the caller. */
async function linkThumbnail(admin: SupabaseClient, userId: string, req: LogCommitRequest, path: unknown) {
  if (req.method !== "photo" || typeof path !== "string" || path.length > 200) return;
  const key = ownedObjectKey(path, userId);
  if (key === null || draftIdFromPath(path) === req.draft_id) return;
  try {
    if (!await strippedThumbnail(admin, userId, path, key, THUMBNAIL_MAX_BYTES)) return;
    const linked = await admin.from("media_objects").update({ entry_id: req.entry_id }).eq("path", path).eq("user_id", userId)
      .eq("kind", "image").is("entry_id", null).is("deleted_at", null).lte("bytes", THUMBNAIL_MAX_BYTES);
    if (linked.error) console.error("thumbnail link failed", { entry_id: req.entry_id, code: linked.error.code });
  } catch (e) { console.error("thumbnail link failed", { entry_id: req.entry_id, error: errName(e) }); }
}
/** Fail closed: a failed policy-profile read marks profile rules unreadable rather than empty. */
async function loadCallerProfile(client: SupabaseClient, userId: string): Promise<{ profile: ConstraintProfile; profileRulesReadable: boolean }> {
  try { return { profile: (await readPolicyProfile(client, userId, new Date())).profile, profileRulesReadable: true }; }
  catch (error) {
    console.warn("[server-log] policy profile unreadable; profile rules fail safe", { error });
    return { profile: (await getProfile(client, userId)).profile, profileRulesReadable: false };
  }
}
/** Null means unreadable (error or malformed flags), never "no diet preferences". */
async function loadCallerPreferenceFlags(client: SupabaseClient): Promise<readonly PreferenceFlag[] | null> {
  try {
    const { data, error } = await client.from("user_settings").select("diet_prefs").maybeSingle();
    if (error) return null;
    const raw = (data as { diet_prefs?: { flags?: unknown } } | null)?.diet_prefs?.flags;
    if (raw !== undefined && raw !== null && (!Array.isArray(raw) || raw.some((f) => typeof f !== "string"))) return null;
    return normalizePreferenceFlags(Array.isArray(raw) ? raw : []);
  } catch { return null; }
}
async function policyIssues(client: SupabaseClient, userId: string, req: LogCommitRequest, label: LabelFoodInput | null) {
  const { profile, profileRulesReadable } = await loadCallerProfile(client, userId);
  const evidence = await evidenceForItems(client, req.items, label, profile.avoid_food_ref_ids);
  const facetEvidence = await loadSuggestionEvidence(userId, req.items.map((item) => ({
    name: "", foodRefId: item.food_ref_id, catalogFoodRevisionId: item.food_revision_id ?? null, grams: item.grams,
    kcalPer100g: null, proteinPer100g: null, carbsPer100g: null, fatPer100g: null,
    macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, verdict: "unverified" as const,
  })), { needsNoCook: false, facets: profileRuleFacets(profile.profileRules) });
  const ready = facetEvidence.status === "ready";
  const fallbackFlags = ready ? [] : await loadCallerPreferenceFlags(client);
  // The facet facts carry no Avoid marks of their own, so the ones found here go on the avoid list they cannot override.
  const marked = evidence.flatMap((item) => item.onAvoidList && item.foodRefId ? [item.foodRefId] : []);
  const issues = logCommitPolicyIssues({ ...profile, avoid_food_ref_ids: [...profile.avoid_food_ref_ids, ...marked] }, req.items,
    ready ? evidence : evidence.map((item) => ({ ...item, preferenceFlags: fallbackFlags ?? [] })), facetEvidence);
  return [...issues,
    ...evidence.flatMap((item, index) => item.avoidUnread ? [{ path: `items.${index}`, message: RULES_UNREADABLE_MESSAGE }] : [])
      .filter((m) => !issues.some((i) => i.path === m.path && i.message === m.message)),
    ...(!ready && fallbackFlags === null ? req.items.map((_, index) => ({ path: `items.${index}`, message: RULES_UNREADABLE_MESSAGE }))
      .filter((m) => !issues.some((i) => i.path === m.path && i.message === m.message)) : []),
    ...(profileRulesReadable ? [] : req.items.map((_, index) => ({ path: `items.${index}`, message: PROFILE_RULES_UNREADABLE })))];
}
/** `flagged` plus the marks of the saved food now on the items. The entry is written by now, so a failed read only marks. */
async function withSavedFoodMarks(client: SupabaseClient, userId: string, req: LogCommitRequest,
  flagged: Awaited<ReturnType<typeof policyIssues>>, created: boolean) {
  // A food just created holds only what the label said, so only a block can be new.
  const after = await policyIssues(client, userId, req, null).then(
    (marks) => created ? marks.filter((m) => m.message.startsWith("blocked:")) : marks,
    (error: unknown) => {
      console.error("policy marks for a label food could not be read", { error: errName(error) });
      return req.items.map((_, index) => ({ path: `items.${index}`, message: RULES_UNREADABLE_MESSAGE }));
    });
  return [...flagged, ...after.filter((m) => !flagged.some((f) => f.path === m.path && f.message === m.message))];
}
const storedItemFlags = (client: SupabaseClient, userId: string, req: LogCommitRequest, items: LogCommitResponse["items"]) =>
  policyIssues(client, userId, { ...req, items: items.map((i) => ({ ...i, confidence: i.confidence ?? undefined })) }, null);
/** Policy marks for an entry written through /api/sync/ops, judged from stored items. */
export async function storedEntryFlags(client: SupabaseClient, userId: string, entryId: string) {
  const items = await storedItems(client, entryId);
  return items.length ? storedItemFlags(client, userId, { items: [] } as unknown as LogCommitRequest, items) : [];
}
async function replayedEntry(client: SupabaseClient, userId: string, req: LogCommitRequest, rev: number) {
  const response = await ok(client, userId, req, rev);
  const flagged = await storedItemFlags(client, userId, req, response.items);
  return { ...response, replayed: true as const, ...(flagged.length ? { flagged } : {}) };
}
export async function applyLogEntry(
  client: SupabaseClient, userId: string, body: unknown,
  extras: { admin?: SupabaseClient; labelFood?: unknown; thumbnailPath?: unknown } = {},
): Promise<LogCommitResponse | LogCommitFailure> {
  const parsed = logCommitRequestSchema.safeParse(body);
  if (!parsed.success) return { status: "invalid", issues: issuesFrom(parsed.error) };
  const req = parsed.data;
  const saved = await savedDraftEntry(client, extras.admin, userId, req);
  if (saved) return replayedEntry(client, userId, { ...req, entry_id: saved.id }, saved.rev);
  const labelCheck = labelFoodOrFailure(req, extras.labelFood);
  if ("status" in labelCheck) return labelCheck;
  const flagged = await policyIssues(client, userId, req, labelCheck.label); // Log marks, never refuses.
  // Validate refs and revisions before creating any label food so refused commits leave none.
  const issues = await unknownRefIssues(client, req, labelCheck.label !== null);
  if (issues.length) return { status: "invalid", issues };
  const stale = await staleRevision(client, req);
  if (stale) return stale;
  const { userFoodId } = await commitLabelFood(client, userId, req, labelCheck.label);
  const result = await queryData<OpResult>(client.rpc("apply_sync_op", { p_user_id: userId, p_op: opFor(req) }));
  if (result.status === "applied") {
    await recordFingerprint(client, userId, req);
    await stampLogOccasionsSafely(client, userId, { ids: [req.entry_id] }); // Stamp applied writes only.
    await deleteCommittedMedia(extras.admin ?? client, userId, req.entry_id, req.draft_id);
    await linkThumbnail(extras.admin ?? client, userId, req, extras.thumbnailPath);
    if (extras.admin && req.draft_id) await markDraftSaved(extras.admin, userId, req.draft_id, req.entry_id);
    // A label was judged above by the placeholder ref, which carries no mark of the saved or newly created food.
    const marks = labelCheck.label ? await withSavedFoodMarks(client, userId, req, flagged, Boolean(userFoodId)) : flagged;
    return { ...(await ok(client, userId, req, result.rev as number)), ...(userFoodId ? { user_food_id: userFoodId } : {}), ...(marks.length ? { flagged: marks } : {}) };
  }
  if (result.status === "duplicate") {
    const row = await queryData<{ rev: number } | null>(client.from("log_entries").select("rev").eq("id", req.entry_id).maybeSingle());
    return row ? replayedEntry(client, userId, req, Number(row.rev)) : { status: "gone" };
  }
  if (result.status === "conflict") return { status: "conflict", current_rev: result.current_rev as number, entity: result.current ?? {} };
  if (result.status === "deleted") return { status: "deleted", deleted_at: result.deleted_at as string };
  if (result.status === "gone") return { status: "gone" };
  return { status: "invalid", issues: [{ path: "entry_id", message: `sync refused the op: ${result.status}` }] };
}
