/** JADOS 07a Clubs & Challenges store (service_role only, after requireAdultSocialUser). */
import { randomBytes, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { chunk, fetchAllChunked, fetchAllRows, fetchByKeyChunks, IN_CHUNK_SIZE } from "@/lib/server/paged-read";
import type { AdultSocialContext } from "@/lib/server/social-auth";
import {
  createOptInCache,
  getMutualBlockedIds,
  moderateAndAuditText,
  resolveVisibleProfileIdsStrict,
  type OptInLookupCache,
} from "@/lib/server/social-store";
import { isCalendarDate } from "@/lib/server/validate";
import type { ChallengeMetricKind, ClubFocus, ClubMemberRole, SocialChallengeView, SocialClubView } from "@/lib/social/types";

type ClubRow = {
  id: string; slug: string; name: string; description: string; focus: ClubFocus;
  creator_profile_id: string; is_active: boolean; created_at: string; updated_at: string;
};
type ClubMemberRow = { club_id: string; profile_id: string; role: ClubMemberRole; joined_at: string };
type ChallengeRow = {
  id: string; club_id: string; title: string; summary: string; metric_kind: ChallengeMetricKind;
  starts_on: string; ends_on: string; created_by: string; is_active: boolean; created_at: string;
};
type ChallengeParticipantRow = { challenge_id: string; profile_id: string; joined_at: string };
type CreatorSummary = { publicProfileId: string; handle: string; displayName: string };

const CLUB_COLS = "id, slug, name, description, focus, creator_profile_id, is_active, created_at, updated_at";
const CHALLENGE_COLS = "id, club_id, title, summary, metric_kind, starts_on, ends_on, created_by, is_active, created_at";
const DEFAULT_CLUB_LIMIT = 100;
const unavail = (msg: string) => new HttpError(503, "social_unavailable", msg);

function slugifyClubName(input: string): string {
  const base = input.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 42);
  return base.length >= 3 ? base : `club-${base || randomBytes(3).toString("hex")}`;
}
const withRandomSlugSuffix = (baseSlug: string): string => `${baseSlug.slice(0, 41)}-${randomBytes(3).toString("hex")}`;

async function loadChunked<T>(fn: () => Promise<T[]>, errorMsg: string): Promise<T[]> {
  try { return await fn(); } catch { throw unavail(errorMsg); }
}

async function loadVisibleCreatorSummaries(
  admin: SupabaseClient,
  profileIds: readonly string[],
  cache: OptInLookupCache,
): Promise<Map<string, CreatorSummary>> {
  const uniqueIds = [...new Set(profileIds.filter(Boolean))];
  if (uniqueIds.length === 0) return new Map();
  const visibleList = [...(await resolveVisibleProfileIdsStrict(admin, uniqueIds, cache))];
  if (visibleList.length === 0) return new Map();
  const rows = await loadChunked(
    () => fetchByKeyChunks<string, { public_profile_id: string; handle: string; display_name: string }>(visibleList, (batch) =>
      admin.schema("social").from("profiles").select("public_profile_id, handle, display_name").in("public_profile_id", batch),
    ),
    "Could not load club creator profiles.",
  );
  return new Map(rows.map((r) => [r.public_profile_id, { publicProfileId: r.public_profile_id, handle: r.handle, displayName: r.display_name }]));
}

async function hydrateClubViews(
  admin: SupabaseClient,
  clubs: readonly ClubRow[],
  viewerProfileId: string,
  blockedIds: Set<string>,
  optInCache: OptInLookupCache,
  options: { joinedOnly?: boolean } = {},
): Promise<SocialClubView[]> {
  if (clubs.length === 0) return [];
  const clubIds = clubs.map((c) => c.id);
  const [rawMembers, allChallenges] = await Promise.all([
    loadChunked(
      () => fetchAllChunked<string, ClubMemberRow>(clubIds, (batch, from, to) =>
        admin.schema("social").from("club_members").select("club_id, profile_id, role, joined_at").in("club_id", batch).order("club_id").order("profile_id").range(from, to),
      ),
      "Could not load club memberships.",
    ),
    loadChunked(
      () => fetchAllChunked<string, ChallengeRow>(clubIds, (batch, from, to) =>
        admin.schema("social").from("challenges").select(CHALLENGE_COLS).in("club_id", batch).eq("is_active", true).order("starts_on", { ascending: false }).order("id", { ascending: false }).range(from, to),
      ),
      "Could not load club challenges.",
    ),
  ]);

  const rawChallenges = allChallenges.filter((ch) => !blockedIds.has(ch.created_by));
  const rawParticipants = rawChallenges.length === 0
    ? []
    : await loadChunked(
        () => fetchAllChunked<string, ChallengeParticipantRow>(rawChallenges.map((c) => c.id), (batch, from, to) =>
          admin.schema("social").from("challenge_participants").select("challenge_id, profile_id, joined_at").in("challenge_id", batch).order("challenge_id").order("profile_id").range(from, to),
        ),
        "Could not load challenge participants.",
      );

  const creatorIds = [...new Set([...clubs.map((c) => c.creator_profile_id), ...rawChallenges.map((c) => c.created_by)])];
  const countOnlyIds = [...new Set([...rawMembers.map((m) => m.profile_id), ...rawParticipants.map((p) => p.profile_id)])]
    .filter((id) => !blockedIds.has(id));
  const [creators, visibleCountIds] = await Promise.all([
    loadVisibleCreatorSummaries(admin, creatorIds, optInCache),
    resolveVisibleProfileIdsStrict(admin, countOnlyIds, optInCache),
  ]);

  const membersByClub = new Map<string, ClubMemberRow[]>();
  for (const m of rawMembers) {
    if (blockedIds.has(m.profile_id) || !visibleCountIds.has(m.profile_id)) continue;
    const list = membersByClub.get(m.club_id) ?? [];
    list.push(m);
    membersByClub.set(m.club_id, list);
  }
  const participantsByChallenge = new Map<string, Set<string>>();
  for (const p of rawParticipants) {
    if (blockedIds.has(p.profile_id) || !visibleCountIds.has(p.profile_id)) continue;
    const set = participantsByChallenge.get(p.challenge_id) ?? new Set<string>();
    set.add(p.profile_id);
    participantsByChallenge.set(p.challenge_id, set);
  }
  const challengesByClub = new Map<string, SocialChallengeView[]>();
  for (const ch of rawChallenges) {
    const creator = creators.get(ch.created_by);
    if (!creator) continue;
    const parts = participantsByChallenge.get(ch.id) ?? new Set<string>();
    const list = challengesByClub.get(ch.club_id) ?? [];
    list.push({
      id: ch.id, clubId: ch.club_id, title: ch.title, summary: ch.summary ?? "",
      metricKind: ch.metric_kind, startsOn: ch.starts_on, endsOn: ch.ends_on,
      createdByHandle: creator.handle, participantCount: parts.size,
      joined: parts.has(viewerProfileId), createdAt: ch.created_at,
    });
    challengesByClub.set(ch.club_id, list);
  }

  const out: SocialClubView[] = [];
  for (const club of clubs) {
    const creator = creators.get(club.creator_profile_id);
    if (!creator) continue;
    const members = membersByClub.get(club.id) ?? [];
    const viewerRow = members.find((m) => m.profile_id === viewerProfileId) ?? null;
    if (options.joinedOnly && !viewerRow) continue;
    out.push({
      id: club.id, slug: club.slug, name: club.name, description: club.description ?? "",
      focus: club.focus, creatorHandle: creator.handle, creatorDisplayName: creator.displayName,
      memberCount: members.length, joined: viewerRow !== null, viewerRole: viewerRow?.role ?? null,
      challenges: challengesByClub.get(club.id) ?? [], createdAt: club.created_at,
    });
  }
  return out;
}

export async function listClubsAndChallenges(
  admin: SupabaseClient,
  viewerProfileId: string,
  options: { q?: string; focus?: ClubFocus; joinedOnly?: boolean; limit?: number; offset?: number } = {},
  seedUserId?: string,
): Promise<SocialClubView[]> {
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  const limit = Math.max(1, Math.min(DEFAULT_CLUB_LIMIT, Math.floor(options.limit ?? DEFAULT_CLUB_LIMIT)));
  const offset = Math.max(0, Math.floor(options.offset ?? 0));

  let joinedIds: string[] | null = null;
  if (options.joinedOnly) {
    const memberships = await loadChunked(
      () => fetchAllRows<{ club_id: string }>((from, to) =>
        admin.schema("social").from("club_members").select("club_id").eq("profile_id", viewerProfileId).order("club_id").range(from, to),
      ),
      "Could not load club memberships.",
    );
    joinedIds = memberships.map((m) => m.club_id);
    if (joinedIds.length === 0) return [];
  }

  // Note: `is_active`, `focus`, and `joinedOnly` push into Postgres; `q` filters after paged read
  // until the unit-test mock in tests/social/jados-clubs-and-07b.test.ts adds `.ilike` support.
  const clubs = await loadChunked(() => {
    const baseQuery = () => {
      let query = admin.schema("social").from("clubs").select(CLUB_COLS).eq("is_active", true);
      if (options.focus) query = query.eq("focus", options.focus);
      return query.order("created_at", { ascending: false }).order("id", { ascending: false });
    };
    return joinedIds
      ? fetchByKeyChunks<string, ClubRow>(joinedIds, (batch) => baseQuery().in("id", batch))
      : fetchAllRows<ClubRow>((from, to) => baseQuery().range(from, to));
  }, "Could not load community clubs.");

  const q = options.q?.trim().toLowerCase() ?? "";
  const filtered = clubs
    .filter((club) => !blockedIds.has(club.creator_profile_id))
    .filter((club) => !q || club.name.toLowerCase().includes(q) || club.description.toLowerCase().includes(q) || club.slug.toLowerCase().includes(q))
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
    .slice(offset, offset + limit);
  if (filtered.length === 0) return [];

  const optInCache = createOptInCache(seedUserId ? [seedUserId] : undefined);
  return hydrateClubViews(admin, filtered, viewerProfileId, blockedIds, optInCache, { joinedOnly: options.joinedOnly });
}

async function readVisibleClubOrThrow(
  admin: SupabaseClient,
  viewerProfileId: string,
  clubId: string,
  seedUserId?: string,
  existingBlocked?: Set<string>,
  existingCache?: OptInLookupCache,
): Promise<{ club: ClubRow; blockedIds: Set<string>; optInCache: OptInLookupCache }> {
  const blockedIds = existingBlocked ?? (await getMutualBlockedIds(admin, viewerProfileId));
  const { data, error } = await admin.schema("social").from("clubs").select(CLUB_COLS).eq("id", clubId).eq("is_active", true).maybeSingle();
  if (error) throw unavail("Could not load club.");
  const club = (data ?? null) as ClubRow | null;
  if (!club || blockedIds.has(club.creator_profile_id)) throw new HttpError(404, "club_not_found", "Club not found.");
  const optInCache = existingCache ?? createOptInCache(seedUserId ? [seedUserId] : undefined);
  if (!(await resolveVisibleProfileIdsStrict(admin, [club.creator_profile_id], optInCache)).has(club.creator_profile_id)) {
    throw new HttpError(404, "club_not_found", "Club not found.");
  }
  return { club, blockedIds, optInCache };
}

async function requireClubMembership(admin: SupabaseClient, clubId: string, profileId: string, message: string): Promise<void> {
  const { data, error } = await admin.schema("social").from("club_members").select("role").eq("club_id", clubId).eq("profile_id", profileId).maybeSingle();
  if (error) throw unavail("Could not verify club membership.");
  if (!data) throw new HttpError(403, "club_membership_required", message);
}

export async function createClub(
  admin: SupabaseClient,
  ctx: AdultSocialContext & { publicProfileId: string },
  input: { name: string; description?: string; focus: ClubFocus; slug?: string },
): Promise<SocialClubView> {
  const cleanName = input.name.trim();
  const cleanDesc = (input.description ?? "").trim();
  const clubId = randomUUID();
  await moderateAndAuditText(admin, {
    subjectType: "post", subjectId: clubId, text: [cleanName, cleanDesc].filter(Boolean).join("\n"), kind: "post", userId: ctx.userId,
  });

  const explicitSlug = input.slug?.trim().toLowerCase();
  const baseSlug = explicitSlug || slugifyClubName(cleanName);
  let candidateSlug = baseSlug;
  const { data: existingSlug, error: slugErr } = await admin.schema("social").from("clubs").select("id").eq("slug", candidateSlug).maybeSingle();
  if (slugErr) throw unavail("Could not verify club slug.");
  if (existingSlug) {
    if (explicitSlug) throw new HttpError(409, "club_slug_taken", "A club with that slug already exists.");
    candidateSlug = withRandomSlugSuffix(baseSlug);
  }

  const nowIso = new Date().toISOString();
  let insertedClub: ClubRow | null = null;
  for (let attempt = 0; attempt < (explicitSlug ? 1 : 4); attempt += 1) {
    const { data, error: insertErr } = await admin
      .schema("social")
      .from("clubs")
      .insert({
        id: clubId, slug: candidateSlug, name: cleanName, description: cleanDesc,
        focus: input.focus, creator_profile_id: ctx.publicProfileId, is_active: true, created_at: nowIso, updated_at: nowIso,
      })
      .select(CLUB_COLS)
      .single();
    if (!insertErr && data) { insertedClub = data as ClubRow; break; }
    if ((insertErr as { code?: string } | null)?.code === "23505") {
      if (explicitSlug) throw new HttpError(409, "club_slug_taken", "A club with that slug already exists.");
      candidateSlug = withRandomSlugSuffix(baseSlug);
      continue;
    }
    throw unavail("Could not create club.");
  }
  if (!insertedClub) throw new HttpError(409, "club_slug_taken", "A club with that slug already exists.");

  const { error: memberErr } = await admin
    .schema("social")
    .from("club_members")
    .upsert({ club_id: clubId, profile_id: ctx.publicProfileId, role: "owner", joined_at: nowIso }, { onConflict: "club_id,profile_id" });
  if (memberErr) throw unavail("Could not register club owner.");

  return {
    id: insertedClub.id, slug: insertedClub.slug, name: insertedClub.name, description: insertedClub.description ?? "",
    focus: insertedClub.focus, creatorHandle: ctx.profile?.handle ?? "", creatorDisplayName: ctx.profile?.displayName ?? "",
    memberCount: 1, joined: true, viewerRole: "owner", challenges: [], createdAt: insertedClub.created_at,
  };
}

export async function joinClub(
  admin: SupabaseClient,
  viewerProfileId: string,
  clubId: string,
  seedUserId?: string,
): Promise<SocialClubView> {
  const { club, blockedIds, optInCache } = await readVisibleClubOrThrow(admin, viewerProfileId, clubId, seedUserId);
  const { data: existing, error: existingErr } = await admin.schema("social").from("club_members").select("role").eq("club_id", clubId).eq("profile_id", viewerProfileId).maybeSingle();
  if (existingErr) throw unavail("Could not check club membership.");
  if (!existing) {
    const { error } = await admin
      .schema("social")
      .from("club_members")
      .upsert({ club_id: clubId, profile_id: viewerProfileId, role: "member", joined_at: new Date().toISOString() }, { onConflict: "club_id,profile_id" });
    if (error) throw unavail("Could not join club.");
  }
  const found = (await hydrateClubViews(admin, [club], viewerProfileId, blockedIds, optInCache))[0];
  if (!found) throw new HttpError(404, "club_not_found", "Club not found.");
  return found;
}

export async function leaveClub(admin: SupabaseClient, viewerProfileId: string, clubId: string): Promise<{ clubId: string }> {
  const { error: delErr } = await admin.schema("social").from("club_members").delete().eq("club_id", clubId).eq("profile_id", viewerProfileId);
  if (delErr) throw unavail("Could not leave club.");

  const clubChallenges = await loadChunked(
    () => fetchAllRows<{ id: string }>((from, to) =>
      admin.schema("social").from("challenges").select("id").eq("club_id", clubId).order("id").range(from, to),
    ),
    "Could not clean up club challenge memberships.",
  );
  for (const batch of chunk(clubChallenges.map((c) => c.id), IN_CHUNK_SIZE)) {
    const { error } = await admin.schema("social").from("challenge_participants").delete().in("challenge_id", batch).eq("profile_id", viewerProfileId);
    if (error) throw unavail("Could not clean up club challenge memberships.");
  }
  return { clubId };
}

export async function createChallenge(
  admin: SupabaseClient,
  ctx: AdultSocialContext & { publicProfileId: string },
  input: { clubId: string; title: string; summary?: string; metricKind: ChallengeMetricKind; startsOn: string; endsOn: string },
): Promise<SocialChallengeView> {
  if (!isCalendarDate(input.startsOn) || !isCalendarDate(input.endsOn) || input.endsOn < input.startsOn) {
    throw new HttpError(400, "invalid_date_range", "Challenge dates must be valid YYYY-MM-DD dates with endsOn on or after startsOn.");
  }
  await readVisibleClubOrThrow(admin, ctx.publicProfileId, input.clubId, ctx.userId);
  await requireClubMembership(admin, input.clubId, ctx.publicProfileId, "Join this club before creating a challenge.");

  const cleanTitle = input.title.trim();
  const cleanSummary = (input.summary ?? "").trim();
  const challengeId = randomUUID();
  await moderateAndAuditText(admin, {
    subjectType: "post", subjectId: challengeId, text: [cleanTitle, cleanSummary].filter(Boolean).join("\n"), kind: "post", userId: ctx.userId,
  });

  const nowIso = new Date().toISOString();
  const { data: inserted, error: insertErr } = await admin
    .schema("social")
    .from("challenges")
    .insert({
      id: challengeId, club_id: input.clubId, title: cleanTitle, summary: cleanSummary,
      metric_kind: input.metricKind, starts_on: input.startsOn, ends_on: input.endsOn,
      created_by: ctx.publicProfileId, is_active: true, created_at: nowIso,
    })
    .select(CHALLENGE_COLS)
    .single();
  if (insertErr || !inserted) throw unavail("Could not create challenge.");

  const { error: partErr } = await admin
    .schema("social")
    .from("challenge_participants")
    .upsert({ challenge_id: challengeId, profile_id: ctx.publicProfileId, joined_at: nowIso }, { onConflict: "challenge_id,profile_id" });
  if (partErr) throw unavail("Could not enroll challenge creator.");

  const row = inserted as ChallengeRow;
  return {
    id: row.id, clubId: row.club_id, title: row.title, summary: row.summary ?? "", metricKind: row.metric_kind,
    startsOn: row.starts_on, endsOn: row.ends_on, createdByHandle: ctx.profile?.handle ?? "",
    participantCount: 1, joined: true, createdAt: row.created_at,
  };
}

export async function joinChallenge(
  admin: SupabaseClient,
  viewerProfileId: string,
  challengeId: string,
  seedUserId?: string,
): Promise<SocialChallengeView> {
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  const { data, error } = await admin.schema("social").from("challenges").select(CHALLENGE_COLS).eq("id", challengeId).eq("is_active", true).maybeSingle();
  if (error) throw unavail("Could not load challenge.");
  const challenge = (data ?? null) as ChallengeRow | null;
  if (!challenge || blockedIds.has(challenge.created_by)) throw new HttpError(404, "challenge_not_found", "Challenge not found.");

  const optInCache = createOptInCache(seedUserId ? [seedUserId] : undefined);
  const { club } = await readVisibleClubOrThrow(admin, viewerProfileId, challenge.club_id, seedUserId, blockedIds, optInCache);
  if (!(await resolveVisibleProfileIdsStrict(admin, [challenge.created_by], optInCache)).has(challenge.created_by)) {
    throw new HttpError(404, "challenge_not_found", "Challenge not found.");
  }
  await requireClubMembership(admin, challenge.club_id, viewerProfileId, "Join this club before joining its challenges.");

  const { error: partErr } = await admin
    .schema("social")
    .from("challenge_participants")
    .upsert({ challenge_id: challengeId, profile_id: viewerProfileId, joined_at: new Date().toISOString() }, { onConflict: "challenge_id,profile_id" });
  if (partErr) throw unavail("Could not join challenge.");

  const view = (await hydrateClubViews(admin, [club], viewerProfileId, blockedIds, optInCache))[0]?.challenges.find((c) => c.id === challengeId);
  if (!view) throw new HttpError(404, "challenge_not_found", "Challenge not found.");
  return view;
}

export async function leaveChallenge(admin: SupabaseClient, viewerProfileId: string, challengeId: string): Promise<{ challengeId: string }> {
  const { error } = await admin.schema("social").from("challenge_participants").delete().eq("challenge_id", challengeId).eq("profile_id", viewerProfileId);
  if (error) throw unavail("Could not leave challenge.");
  return { challengeId };
}
