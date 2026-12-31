/** JADOS 07b: recipient DM opt-in/caps/cooldown and safety reporting (free-text stays gated separately). */
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { fetchAllChunked, fetchAllRows } from "@/lib/server/paged-read";
import { keepReportedText } from "@/lib/server/social-review";
import { createOptInCache, getMutualBlockedIds, resolveVisibleProfileIdsStrict } from "@/lib/server/social-store";
import type { DmAllowScope, DmPreferencesView, ModerationReportReason, ModerationReportStatus,
  ModerationReportTargetKind, ModerationReportView } from "@/lib/social/types";

export const DEFAULT_DM_PREFERENCES: DmPreferencesView = { allowDmsFrom: "none", dailyCap: 20, cooldownSeconds: 30, updatedAt: null };
type DmPrefRow = { profile_id: string; allow_dms_from: DmAllowScope; daily_cap: number; cooldown_seconds: number; updated_at: string };
type ReportRow = {
  id: string; reporter_profile_id: string; target_kind: ModerationReportTargetKind; target_id: string;
  reason: ModerationReportReason; detail: string; status: ModerationReportStatus; created_at: string;
};
const DM_COLS = "profile_id, allow_dms_from, daily_cap, cooldown_seconds, updated_at";
const REPORT_COLS = "id, reporter_profile_id, target_kind, target_id, reason, detail, status, created_at";
const toDmPrefView = (row: DmPrefRow | null): DmPreferencesView =>
  row ? { allowDmsFrom: row.allow_dms_from, dailyCap: row.daily_cap, cooldownSeconds: row.cooldown_seconds, updatedAt: row.updated_at }
    : { ...DEFAULT_DM_PREFERENCES };
const toReportView = (row: ReportRow): ModerationReportView => ({
  id: row.id, targetKind: row.target_kind, targetId: row.target_id, reason: row.reason,
  detail: row.detail ?? "", status: row.status, createdAt: row.created_at,
});
const unavail = (msg: string) => new HttpError(503, "social_unavailable", msg);
const reportNotFound = (kind: string) => new HttpError(404, "report_target_not_found", `Reported ${kind} not found.`);

export async function getDmPreferences(admin: SupabaseClient, profileId: string): Promise<DmPreferencesView> {
  const { data, error } = await admin.schema("social").from("dm_preferences").select(DM_COLS).eq("profile_id", profileId).maybeSingle();
  if (error) throw unavail("Could not load messaging preferences.");
  return toDmPrefView((data ?? null) as DmPrefRow | null);
}
export async function updateDmPreferences(
  admin: SupabaseClient, profileId: string, input: { allowDmsFrom: DmAllowScope; dailyCap: number; cooldownSeconds: number },
): Promise<DmPreferencesView> {
  const row = {
    profile_id: profileId, allow_dms_from: input.allowDmsFrom, daily_cap: input.dailyCap,
    cooldown_seconds: input.cooldownSeconds, updated_at: new Date().toISOString(),
  };
  const { data, error } = await admin.schema("social").from("dm_preferences")
    .upsert(row, { onConflict: "profile_id" }).select(DM_COLS).single();
  if (error || !data) throw unavail("Could not save messaging preferences.");
  return toDmPrefView(data as DmPrefRow);
}
export async function assertDmDeliveryAllowed(
  admin: SupabaseClient, senderProfileId: string, recipientProfileId: string, now: Date = new Date(),
): Promise<void> {
  const prefs = await getDmPreferences(admin, recipientProfileId);
  if (prefs.allowDmsFrom === "none") throw new HttpError(403, "dm_opt_in_required", "This member is not accepting direct messages.");
  if (prefs.allowDmsFrom === "mutuals") {
    const follows = (from: string, to: string) => admin.schema("social").from("follows").select("follower_profile_id")
      .eq("follower_profile_id", from).eq("following_profile_id", to).maybeSingle();
    const [a, b] = await Promise.all([follows(senderProfileId, recipientProfileId), follows(recipientProfileId, senderProfileId)]);
    if (a.error || b.error) throw unavail("Could not verify follow relationship.");
    if (!a.data || !b.data) {
      throw new HttpError(403, "dm_mutuals_only", "This member only accepts direct messages from mutual followers.");
    }
  }
  let sharedConvIds: string[];
  try {
    const sm = await fetchAllRows<{ conversation_id: string }>((from, to) => admin.schema("social").from("conversation_members")
      .select("conversation_id").eq("profile_id", senderProfileId).order("conversation_id").range(from, to));
    const senderConvIds = sm.map((r) => r.conversation_id);
    if (!senderConvIds.length) return;
    const shared = await fetchAllChunked<string, { conversation_id: string }>(senderConvIds, (batch, from, to) =>
      admin.schema("social").from("conversation_members").select("conversation_id").in("conversation_id", batch)
        .eq("profile_id", recipientProfileId).order("conversation_id").range(from, to));
    sharedConvIds = shared.map((r) => r.conversation_id);
  } catch { throw unavail("Could not verify message rate limits."); }
  if (!sharedConvIds.length) return;
  const dayAgoIso = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const { data: recentMsgs, error: msgErr } = await admin.schema("social").from("messages").select("id, created_at")
    .in("conversation_id", sharedConvIds).eq("sender_profile_id", senderProfileId)
    .gte("created_at", dayAgoIso).order("created_at", { ascending: false }).limit(prefs.dailyCap + 1);
  if (msgErr) throw unavail("Could not verify message rate limits.");
  const rows = (recentMsgs ?? []) as { id: string; created_at: string }[];
  if (rows.length > 0) {
    const latestMs = Date.parse(rows[0].created_at);
    if (Number.isFinite(latestMs) && now.getTime() - latestMs < prefs.cooldownSeconds * 1000) {
      throw new HttpError(429, "dm_cooldown", "Please wait before sending another message to this member.");
    }
  }
  if (rows.length >= prefs.dailyCap) {
    throw new HttpError(429, "dm_daily_cap", "Daily direct message limit reached for this member.");
  }
}
async function assertReportTargetAccessible(
  admin: SupabaseClient, reporterProfileId: string, targetKind: ModerationReportTargetKind, targetId: string, seedUserId?: string,
): Promise<void> {
  const blockedIds = await getMutualBlockedIds(admin, reporterProfileId);
  const optInCache = createOptInCache(seedUserId ? [seedUserId] : undefined);
  const requireVisible = async (ids: string[]) => {
    if (ids.some((id) => blockedIds.has(id))) throw reportNotFound(targetKind);
    const visible = await resolveVisibleProfileIdsStrict(admin, ids, optInCache);
    if (ids.some((id) => !visible.has(id))) throw reportNotFound(targetKind);
  };
  const readOne = async <T>(table: string, cols: string, id = targetId): Promise<T | null> => {
    const { data, error } = await admin.schema("social").from(table).select(cols).eq("id", id).maybeSingle();
    if (error) throw unavail("Could not verify report target.");
    return (data ?? null) as T | null;
  };
  if (targetKind === "profile") {
    if (targetId === reporterProfileId) throw new HttpError(400, "cannot_report_self", "You cannot report your own profile.");
    return requireVisible([targetId]);
  }
  if (targetKind === "post") {
    const post = await readOne<{ author_profile_id: string; status: string }>("posts", "id, author_profile_id, status");
    if (!post || post.status !== "published") throw reportNotFound("post");
    return requireVisible([post.author_profile_id]);
  }
  if (targetKind === "comment") {
    const comment = await readOne<{ post_id: string; author_profile_id: string; status: string }>(
      "comments", "id, post_id, author_profile_id, status");
    if (!comment || comment.status !== "published") throw reportNotFound("comment");
    const post = await readOne<{ author_profile_id: string; status: string }>("posts", "id, author_profile_id, status", comment.post_id);
    if (!post || post.status !== "published") throw reportNotFound("comment");
    return requireVisible([comment.author_profile_id, post.author_profile_id]);
  }
  if (targetKind === "club") {
    const club = await readOne<{ creator_profile_id: string; is_active: boolean }>("clubs", "id, creator_profile_id, is_active");
    if (!club || !club.is_active) throw reportNotFound("club");
    return requireVisible([club.creator_profile_id]);
  }
  if (targetKind === "event" || targetKind === "challenge") {
    const plan = await readOne<{ club_id: string; created_by: string; is_active: boolean }>(targetKind === "event" ? "club_events" : "challenges", "id, club_id, created_by, is_active");
    const club = plan?.is_active ? await readOne<{ creator_profile_id: string; is_active: boolean }>("clubs", "id, creator_profile_id, is_active", plan.club_id) : null;
    if (!plan || !club?.is_active) throw reportNotFound(targetKind);
    if (targetKind === "event") {
      const { data, error } = await admin.schema("social").from("club_members").select("profile_id").eq("club_id", plan.club_id).eq("profile_id", reporterProfileId).maybeSingle();
      if (error) throw unavail("Could not verify report target.");
      // Only the members of a club see its events.
      if (!data) throw reportNotFound("event");
    }
    return requireVisible([...new Set([plan.created_by, club.creator_profile_id])]);
  }
  const msg = await readOne<{ conversation_id: string; sender_profile_id: string }>("messages", "id, conversation_id, sender_profile_id");
  if (!msg || blockedIds.has(msg.sender_profile_id)) throw reportNotFound("message");
  const { data: memberData, error: memErr } = await admin.schema("social").from("conversation_members").select("profile_id")
    .eq("conversation_id", msg.conversation_id).eq("profile_id", reporterProfileId).maybeSingle();
  if (memErr) throw unavail("Could not verify report target.");
  if (!memberData) throw reportNotFound("message");
  await requireVisible([msg.sender_profile_id]);
}
async function hideReportedPostInFeed(
  admin: SupabaseClient, reporterProfileId: string, postId: string, reason: ModerationReportReason,
): Promise<void> {
  const { error } = await admin.schema("social").from("post_reactions").upsert(
    { post_id: postId, viewer_profile_id: reporterProfileId, kind: "report", reason }, { onConflict: "post_id,viewer_profile_id,kind" });
  if (error) throw unavail("Could not hide reported post from your feed.");
}
async function readOpenReport(
  admin: SupabaseClient, reporterProfileId: string, targetKind: ModerationReportTargetKind, targetId: string,
): Promise<ReportRow | null> {
  const { data, error } = await admin.schema("social").from("moderation_reports").select(REPORT_COLS)
    .eq("reporter_profile_id", reporterProfileId).eq("target_kind", targetKind).eq("target_id", targetId)
    .in("status", ["open", "reviewing"]).maybeSingle();
  if (error) throw unavail("Could not submit safety report.");
  return (data ?? null) as ReportRow | null;
}
export async function submitModerationReport(
  admin: SupabaseClient, reporterProfileId: string,
  input: { targetKind: ModerationReportTargetKind; targetId: string; reason: ModerationReportReason; detail?: string },
  seedUserId?: string,
): Promise<{ report: ModerationReportView; duplicate: boolean }> {
  await assertReportTargetAccessible(admin, reporterProfileId, input.targetKind, input.targetId, seedUserId);
  const finish = async (row: ReportRow, duplicate: boolean) => {
    if (input.targetKind === "post") await hideReportedPostInFeed(admin, reporterProfileId, input.targetId, input.reason);
    return { report: toReportView(row), duplicate };
  };
  const existing = await readOpenReport(admin, reporterProfileId, input.targetKind, input.targetId);
  if (existing) return finish(existing, true);
  const { data: inserted, error: insertErr } = await admin.schema("social").from("moderation_reports").insert({
    id: randomUUID(), reporter_profile_id: reporterProfileId, target_kind: input.targetKind, target_id: input.targetId,
    reason: input.reason, detail: (input.detail ?? "").trim().slice(0, 500), status: "open", created_at: new Date().toISOString(),
  }).select(REPORT_COLS).single();
  if (insertErr || !inserted) {
    if ((insertErr as { code?: string } | null)?.code === "23505") {
      const raced = await readOpenReport(admin, reporterProfileId, input.targetKind, input.targetId);
      if (raced) return finish(raced, true);
    }
    throw unavail("Could not submit safety report.");
  }
  const made = inserted as ReportRow;
  await keepReportedText(admin, { ...input, id: made.id, at: made.created_at });
  return finish(made, false);
}
export async function listMyModerationReports(admin: SupabaseClient, reporterProfileId: string): Promise<ModerationReportView[]> {
  const { data, error } = await admin.schema("social").from("moderation_reports").select(REPORT_COLS)
    .eq("reporter_profile_id", reporterProfileId).order("created_at", { ascending: false }).limit(50);
  if (error) throw unavail("Could not load submitted reports.");
  return ((data ?? []) as ReportRow[]).map(toReportView);
}
