/**
 * JADOS Community 07b: Moderated Interaction Safeguards.
 *
 * Implements:
 *   1. Recipient DM opt-in (`none` default fail-closed, `mutuals`, `members`), per-recipient daily
 *      volume cap (1..100), and per-recipient cooldown (5..3600s).
 *   2. Community safety reporting (`social.moderation_reports`) with full Gate 07a visibility,
 *      published/active status, mutual-block isolation, open-report deduplication, and persistent
 *      feed-hide sync (`social.post_reactions` kind='report') for reported posts.
 *
 * Note: Free-text comments and DMs stay launch-restricted (`JADOS_SOCIAL_FREE_TEXT !== "on"`) until
 * moderation ops staffing & escalation pass 07b release review.
 */
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import {
  createOptInCache,
  getMutualBlockedIds,
  resolveVisibleProfileIdsStrict,
} from "@/lib/server/social-store";
import type {
  DmAllowScope,
  DmPreferencesView,
  ModerationReportReason,
  ModerationReportStatus,
  ModerationReportTargetKind,
  ModerationReportView,
} from "@/lib/social/types";

export const DEFAULT_DM_PREFERENCES: DmPreferencesView = {
  allowDmsFrom: "none",
  dailyCap: 20,
  cooldownSeconds: 30,
  updatedAt: null,
};

type DmPrefRow = {
  profile_id: string;
  allow_dms_from: DmAllowScope;
  daily_cap: number;
  cooldown_seconds: number;
  updated_at: string;
};

type ReportRow = {
  id: string;
  reporter_profile_id: string;
  target_kind: ModerationReportTargetKind;
  target_id: string;
  reason: ModerationReportReason;
  detail: string;
  status: ModerationReportStatus;
  created_at: string;
};

function toDmPrefView(row: DmPrefRow | null): DmPreferencesView {
  if (!row) return { ...DEFAULT_DM_PREFERENCES };
  return {
    allowDmsFrom: row.allow_dms_from,
    dailyCap: row.daily_cap,
    cooldownSeconds: row.cooldown_seconds,
    updatedAt: row.updated_at,
  };
}

function toReportView(row: ReportRow): ModerationReportView {
  return {
    id: row.id,
    targetKind: row.target_kind,
    targetId: row.target_id,
    reason: row.reason,
    detail: row.detail ?? "",
    status: row.status,
    createdAt: row.created_at,
  };
}

export async function getDmPreferences(
  admin: SupabaseClient,
  profileId: string,
): Promise<DmPreferencesView> {
  const { data, error } = await admin
    .schema("social")
    .from("dm_preferences")
    .select("profile_id, allow_dms_from, daily_cap, cooldown_seconds, updated_at")
    .eq("profile_id", profileId)
    .maybeSingle();

  if (error) {
    throw new HttpError(503, "social_unavailable", "Could not load messaging preferences.");
  }
  return toDmPrefView((data ?? null) as DmPrefRow | null);
}

export async function updateDmPreferences(
  admin: SupabaseClient,
  profileId: string,
  input: { allowDmsFrom: DmAllowScope; dailyCap: number; cooldownSeconds: number },
): Promise<DmPreferencesView> {
  const nowIso = new Date().toISOString();
  const { data, error } = await admin
    .schema("social")
    .from("dm_preferences")
    .upsert(
      {
        profile_id: profileId,
        allow_dms_from: input.allowDmsFrom,
        daily_cap: input.dailyCap,
        cooldown_seconds: input.cooldownSeconds,
        updated_at: nowIso,
      },
      { onConflict: "profile_id" },
    )
    .select("profile_id, allow_dms_from, daily_cap, cooldown_seconds, updated_at")
    .single();

  if (error || !data) {
    throw new HttpError(503, "social_unavailable", "Could not save messaging preferences.");
  }
  return toDmPrefView(data as DmPrefRow);
}

/**
 * Enforces 07b recipient DM opt-in, mutual-follow requirement (when configured),
 * per-recipient cooldown, and per-recipient 24-hour daily cap before a DM is moderated or saved.
 */
export async function assertDmDeliveryAllowed(
  admin: SupabaseClient,
  senderProfileId: string,
  recipientProfileId: string,
  now: Date = new Date(),
): Promise<void> {
  const prefs = await getDmPreferences(admin, recipientProfileId);

  if (prefs.allowDmsFrom === "none") {
    throw new HttpError(
      403,
      "dm_opt_in_required",
      "This member is not accepting direct messages.",
    );
  }

  if (prefs.allowDmsFrom === "mutuals") {
    const [senderFollowsRes, recipientFollowsRes] = await Promise.all([
      admin
        .schema("social")
        .from("follows")
        .select("follower_profile_id")
        .eq("follower_profile_id", senderProfileId)
        .eq("following_profile_id", recipientProfileId)
        .maybeSingle(),
      admin
        .schema("social")
        .from("follows")
        .select("follower_profile_id")
        .eq("follower_profile_id", recipientProfileId)
        .eq("following_profile_id", senderProfileId)
        .maybeSingle(),
    ]);
    if (senderFollowsRes.error || recipientFollowsRes.error) {
      throw new HttpError(503, "social_unavailable", "Could not verify follow relationship.");
    }
    if (!senderFollowsRes.data || !recipientFollowsRes.data) {
      throw new HttpError(
        403,
        "dm_mutuals_only",
        "This member only accepts direct messages from mutual followers.",
      );
    }
  }

  // Locate shared conversation(s) between sender and recipient to enforce per-recipient cap & cooldown.
  const { data: senderMemberships, error: smErr } = await admin
    .schema("social")
    .from("conversation_members")
    .select("conversation_id")
    .eq("profile_id", senderProfileId);
  if (smErr) {
    throw new HttpError(503, "social_unavailable", "Could not verify message rate limits.");
  }

  const senderConvIds = ((senderMemberships ?? []) as { conversation_id: string }[]).map(
    (r) => r.conversation_id,
  );
  if (senderConvIds.length === 0) return;

  const { data: sharedMemberships, error: recErr } = await admin
    .schema("social")
    .from("conversation_members")
    .select("conversation_id")
    .in("conversation_id", senderConvIds)
    .eq("profile_id", recipientProfileId);
  if (recErr) {
    throw new HttpError(503, "social_unavailable", "Could not verify message rate limits.");
  }

  const sharedConvIds = ((sharedMemberships ?? []) as { conversation_id: string }[]).map(
    (r) => r.conversation_id,
  );
  if (sharedConvIds.length === 0) return;

  const dayAgoIso = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const { data: recentMsgs, error: msgErr } = await admin
    .schema("social")
    .from("messages")
    .select("id, created_at")
    .in("conversation_id", sharedConvIds)
    .eq("sender_profile_id", senderProfileId)
    .gte("created_at", dayAgoIso)
    .order("created_at", { ascending: false })
    .limit(prefs.dailyCap + 1);

  if (msgErr) {
    throw new HttpError(503, "social_unavailable", "Could not verify message rate limits.");
  }

  const rows = (recentMsgs ?? []) as { id: string; created_at: string }[];
  if (rows.length > 0) {
    const latestMs = Date.parse(rows[0].created_at);
    if (Number.isFinite(latestMs) && now.getTime() - latestMs < prefs.cooldownSeconds * 1000) {
      throw new HttpError(
        429,
        "dm_cooldown",
        "Please wait before sending another message to this member.",
      );
    }
  }

  if (rows.length >= prefs.dailyCap) {
    throw new HttpError(
      429,
      "dm_daily_cap",
      "Daily direct message limit reached for this member.",
    );
  }
}

/**
 * Enforces full Gate 07a visibility, active/published status, and mutual-block isolation on every
 * reportable target so arbitrary UUIDs for minor, suspended, opted-out, mutually-blocked,
 * withdrawn, or rejected rows always return the same 404 `report_target_not_found`.
 */
async function assertReportTargetAccessible(
  admin: SupabaseClient,
  reporterProfileId: string,
  targetKind: ModerationReportTargetKind,
  targetId: string,
  seedUserId?: string,
): Promise<void> {
  const blockedIds = await getMutualBlockedIds(admin, reporterProfileId);
  const optInCache = createOptInCache(seedUserId ? [seedUserId] : undefined);

  if (targetKind === "profile") {
    if (targetId === reporterProfileId) {
      throw new HttpError(400, "cannot_report_self", "You cannot report your own profile.");
    }
    if (blockedIds.has(targetId)) {
      throw new HttpError(404, "report_target_not_found", "Reported profile not found.");
    }
    const visible = await resolveVisibleProfileIdsStrict(admin, [targetId], optInCache);
    if (!visible.has(targetId)) {
      throw new HttpError(404, "report_target_not_found", "Reported profile not found.");
    }
    return;
  }

  if (targetKind === "post") {
    const { data, error } = await admin
      .schema("social")
      .from("posts")
      .select("id, author_profile_id, status")
      .eq("id", targetId)
      .maybeSingle();
    if (error) throw new HttpError(503, "social_unavailable", "Could not verify report target.");
    const post = (data ?? null) as { id: string; author_profile_id: string; status: string } | null;
    if (!post || post.status !== "published" || blockedIds.has(post.author_profile_id)) {
      throw new HttpError(404, "report_target_not_found", "Reported post not found.");
    }
    const visible = await resolveVisibleProfileIdsStrict(admin, [post.author_profile_id], optInCache);
    if (!visible.has(post.author_profile_id)) {
      throw new HttpError(404, "report_target_not_found", "Reported post not found.");
    }
    return;
  }

  if (targetKind === "comment") {
    const { data, error } = await admin
      .schema("social")
      .from("comments")
      .select("id, post_id, author_profile_id, status")
      .eq("id", targetId)
      .maybeSingle();
    if (error) throw new HttpError(503, "social_unavailable", "Could not verify report target.");
    const comment = (data ?? null) as {
      id: string;
      post_id: string;
      author_profile_id: string;
      status: string;
    } | null;
    if (!comment || comment.status !== "published" || blockedIds.has(comment.author_profile_id)) {
      throw new HttpError(404, "report_target_not_found", "Reported comment not found.");
    }
    const { data: postData, error: postErr } = await admin
      .schema("social")
      .from("posts")
      .select("id, author_profile_id, status")
      .eq("id", comment.post_id)
      .maybeSingle();
    if (postErr) throw new HttpError(503, "social_unavailable", "Could not verify report target.");
    const post = (postData ?? null) as { id: string; author_profile_id: string; status: string } | null;
    if (!post || post.status !== "published" || blockedIds.has(post.author_profile_id)) {
      throw new HttpError(404, "report_target_not_found", "Reported comment not found.");
    }
    const visible = await resolveVisibleProfileIdsStrict(
      admin,
      [comment.author_profile_id, post.author_profile_id],
      optInCache,
    );
    if (!visible.has(comment.author_profile_id) || !visible.has(post.author_profile_id)) {
      throw new HttpError(404, "report_target_not_found", "Reported comment not found.");
    }
    return;
  }

  if (targetKind === "club") {
    const { data, error } = await admin
      .schema("social")
      .from("clubs")
      .select("id, creator_profile_id, is_active")
      .eq("id", targetId)
      .maybeSingle();
    if (error) throw new HttpError(503, "social_unavailable", "Could not verify report target.");
    const club = (data ?? null) as { id: string; creator_profile_id: string; is_active: boolean } | null;
    if (!club || !club.is_active || blockedIds.has(club.creator_profile_id)) {
      throw new HttpError(404, "report_target_not_found", "Reported club not found.");
    }
    const visible = await resolveVisibleProfileIdsStrict(admin, [club.creator_profile_id], optInCache);
    if (!visible.has(club.creator_profile_id)) {
      throw new HttpError(404, "report_target_not_found", "Reported club not found.");
    }
    return;
  }

  // targetKind === "message": reporter must belong to the message's conversation, sender must not
  // be mutually blocked, and sender must still be an active/adult/opted-in member.
  const { data: msgData, error: msgErr } = await admin
    .schema("social")
    .from("messages")
    .select("id, conversation_id, sender_profile_id")
    .eq("id", targetId)
    .maybeSingle();
  if (msgErr) throw new HttpError(503, "social_unavailable", "Could not verify report target.");
  const msg = (msgData ?? null) as {
    id: string;
    conversation_id: string;
    sender_profile_id: string;
  } | null;
  if (!msg || blockedIds.has(msg.sender_profile_id)) {
    throw new HttpError(404, "report_target_not_found", "Reported message not found.");
  }

  const { data: memberData, error: memErr } = await admin
    .schema("social")
    .from("conversation_members")
    .select("profile_id")
    .eq("conversation_id", msg.conversation_id)
    .eq("profile_id", reporterProfileId)
    .maybeSingle();
  if (memErr) throw new HttpError(503, "social_unavailable", "Could not verify report target.");
  if (!memberData) {
    throw new HttpError(404, "report_target_not_found", "Reported message not found.");
  }

  const visible = await resolveVisibleProfileIdsStrict(admin, [msg.sender_profile_id], optInCache);
  if (!visible.has(msg.sender_profile_id)) {
    throw new HttpError(404, "report_target_not_found", "Reported message not found.");
  }
}

async function hideReportedPostInFeed(
  admin: SupabaseClient,
  reporterProfileId: string,
  postId: string,
  reason: ModerationReportReason,
): Promise<void> {
  const { error } = await admin
    .schema("social")
    .from("post_reactions")
    .upsert(
      {
        post_id: postId,
        viewer_profile_id: reporterProfileId,
        kind: "report",
        reason,
      },
      { onConflict: "post_id,viewer_profile_id,kind" },
    );
  if (error) {
    throw new HttpError(503, "social_unavailable", "Could not hide reported post from your feed.");
  }
}

export async function submitModerationReport(
  admin: SupabaseClient,
  reporterProfileId: string,
  input: {
    targetKind: ModerationReportTargetKind;
    targetId: string;
    reason: ModerationReportReason;
    detail?: string;
  },
  seedUserId?: string,
): Promise<{ report: ModerationReportView; duplicate: boolean }> {
  await assertReportTargetAccessible(
    admin,
    reporterProfileId,
    input.targetKind,
    input.targetId,
    seedUserId,
  );

  const { data: existingData, error: existingErr } = await admin
    .schema("social")
    .from("moderation_reports")
    .select("id, reporter_profile_id, target_kind, target_id, reason, detail, status, created_at")
    .eq("reporter_profile_id", reporterProfileId)
    .eq("target_kind", input.targetKind)
    .eq("target_id", input.targetId)
    .in("status", ["open", "reviewing"])
    .maybeSingle();

  if (existingErr) {
    throw new HttpError(503, "social_unavailable", "Could not submit safety report.");
  }
  if (existingData) {
    if (input.targetKind === "post") {
      await hideReportedPostInFeed(admin, reporterProfileId, input.targetId, input.reason);
    }
    return { report: toReportView(existingData as ReportRow), duplicate: true };
  }

  const nowIso = new Date().toISOString();
  const { data: inserted, error: insertErr } = await admin
    .schema("social")
    .from("moderation_reports")
    .insert({
      id: randomUUID(),
      reporter_profile_id: reporterProfileId,
      target_kind: input.targetKind,
      target_id: input.targetId,
      reason: input.reason,
      detail: (input.detail ?? "").trim().slice(0, 500),
      status: "open",
      created_at: nowIso,
    })
    .select("id, reporter_profile_id, target_kind, target_id, reason, detail, status, created_at")
    .single();

  if (insertErr || !inserted) {
    // Handle concurrent duplicate open report gracefully on unique index collision.
    if ((insertErr as { code?: string } | null)?.code === "23505") {
      const { data: raced } = await admin
        .schema("social")
        .from("moderation_reports")
        .select("id, reporter_profile_id, target_kind, target_id, reason, detail, status, created_at")
        .eq("reporter_profile_id", reporterProfileId)
        .eq("target_kind", input.targetKind)
        .eq("target_id", input.targetId)
        .in("status", ["open", "reviewing"])
        .maybeSingle();
      if (raced) {
        if (input.targetKind === "post") {
          await hideReportedPostInFeed(admin, reporterProfileId, input.targetId, input.reason);
        }
        return { report: toReportView(raced as ReportRow), duplicate: true };
      }
    }
    throw new HttpError(503, "social_unavailable", "Could not submit safety report.");
  }

  if (input.targetKind === "post") {
    await hideReportedPostInFeed(admin, reporterProfileId, input.targetId, input.reason);
  }

  return { report: toReportView(inserted as ReportRow), duplicate: false };
}

export async function listMyModerationReports(
  admin: SupabaseClient,
  reporterProfileId: string,
): Promise<ModerationReportView[]> {
  const { data, error } = await admin
    .schema("social")
    .from("moderation_reports")
    .select("id, reporter_profile_id, target_kind, target_id, reason, detail, status, created_at")
    .eq("reporter_profile_id", reporterProfileId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    throw new HttpError(503, "social_unavailable", "Could not load submitted reports.");
  }
  return ((data ?? []) as ReportRow[]).map(toReportView);
}
