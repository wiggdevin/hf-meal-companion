/**
 * JADOS Community 07a: Clubs & Challenges server store.
 *
 * Accessed exclusively through `service_role` AFTER `requireUser` -> `requireAdultSocialUser` ->
 * `assertSocialProfileReady`. Enforces mutual block filtering, strict active/adult/opted-in
 * visibility (failing closed with 503 on visibility read errors), chunked queries, and atomic
 * slug conflict handling. Never exposes `user_id` or private account fields.
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { chunk, fetchAllRows, IN_CHUNK_SIZE } from "@/lib/server/paged-read";
import type { AdultSocialContext } from "@/lib/server/social-auth";
import {
  createOptInCache,
  getMutualBlockedIds,
  moderateAndAuditText,
  resolveVisibleProfileIdsStrict,
  type OptInLookupCache,
} from "@/lib/server/social-store";
import { isCalendarDate } from "@/lib/server/validate";
import type {
  ChallengeMetricKind,
  ClubFocus,
  ClubMemberRole,
  SocialChallengeView,
  SocialClubView,
} from "@/lib/social/types";

type ClubRow = {
  id: string;
  slug: string;
  name: string;
  description: string;
  focus: ClubFocus;
  creator_profile_id: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

type ClubMemberRow = {
  club_id: string;
  profile_id: string;
  role: ClubMemberRole;
  joined_at: string;
};

type ChallengeRow = {
  id: string;
  club_id: string;
  title: string;
  summary: string;
  metric_kind: ChallengeMetricKind;
  starts_on: string;
  ends_on: string;
  created_by: string;
  is_active: boolean;
  created_at: string;
};

type ChallengeParticipantRow = {
  challenge_id: string;
  profile_id: string;
  joined_at: string;
};

type CreatorSummary = {
  publicProfileId: string;
  handle: string;
  displayName: string;
};

function slugifyClubName(input: string): string {
  const base = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 42);
  if (base.length >= 3) return base;
  return `club-${base || randomBytes(3).toString("hex")}`;
}

function withRandomSlugSuffix(baseSlug: string): string {
  return `${baseSlug.slice(0, 41)}-${randomBytes(3).toString("hex")}`;
}

/**
 * Loads lightweight handle/displayName for visible creators ONLY (no badges, no follow graph).
 * Throws 503 `social_unavailable` if visibility or profile reads fail.
 */
async function loadVisibleCreatorSummaries(
  admin: SupabaseClient,
  profileIds: readonly string[],
  cache: OptInLookupCache,
): Promise<Map<string, CreatorSummary>> {
  const uniqueIds = [...new Set(profileIds.filter(Boolean))];
  if (uniqueIds.length === 0) return new Map();

  const visibleIds = await resolveVisibleProfileIdsStrict(admin, uniqueIds, cache);
  const visibleList = [...visibleIds];
  if (visibleList.length === 0) return new Map();

  const batches = await Promise.all(
    chunk(visibleList, IN_CHUNK_SIZE).map((batch) =>
      admin
        .schema("social")
        .from("profiles")
        .select("public_profile_id, handle, display_name")
        .in("public_profile_id", batch),
    ),
  );
  const map = new Map<string, CreatorSummary>();
  for (const res of batches) {
    if (res.error) {
      throw new HttpError(503, "social_unavailable", "Could not load club creator profiles.");
    }
    for (const row of (res.data ?? []) as {
      public_profile_id: string;
      handle: string;
      display_name: string;
    }[]) {
      map.set(row.public_profile_id, {
        publicProfileId: row.public_profile_id,
        handle: row.handle,
        displayName: row.display_name,
      });
    }
  }
  return map;
}

async function fetchClubMembersChunked(
  admin: SupabaseClient,
  clubIds: readonly string[],
): Promise<ClubMemberRow[]> {
  if (clubIds.length === 0) return [];
  const batches = await Promise.all(
    chunk(clubIds, IN_CHUNK_SIZE).map((batch) =>
      admin
        .schema("social")
        .from("club_members")
        .select("club_id, profile_id, role, joined_at")
        .in("club_id", batch),
    ),
  );
  const out: ClubMemberRow[] = [];
  for (const res of batches) {
    if (res.error) {
      throw new HttpError(503, "social_unavailable", "Could not load club memberships.");
    }
    out.push(...((res.data ?? []) as ClubMemberRow[]));
  }
  return out;
}

async function fetchClubChallengesChunked(
  admin: SupabaseClient,
  clubIds: readonly string[],
): Promise<ChallengeRow[]> {
  if (clubIds.length === 0) return [];
  const batches = await Promise.all(
    chunk(clubIds, IN_CHUNK_SIZE).map((batch) =>
      admin
        .schema("social")
        .from("challenges")
        .select("id, club_id, title, summary, metric_kind, starts_on, ends_on, created_by, is_active, created_at")
        .in("club_id", batch)
        .eq("is_active", true)
        .order("starts_on", { ascending: false }),
    ),
  );
  const out: ChallengeRow[] = [];
  for (const res of batches) {
    if (res.error) {
      throw new HttpError(503, "social_unavailable", "Could not load club challenges.");
    }
    out.push(...((res.data ?? []) as ChallengeRow[]));
  }
  return out;
}

async function fetchChallengeParticipantsChunked(
  admin: SupabaseClient,
  challengeIds: readonly string[],
): Promise<ChallengeParticipantRow[]> {
  if (challengeIds.length === 0) return [];
  const batches = await Promise.all(
    chunk(challengeIds, IN_CHUNK_SIZE).map((batch) =>
      admin
        .schema("social")
        .from("challenge_participants")
        .select("challenge_id, profile_id, joined_at")
        .in("challenge_id", batch),
    ),
  );
  const out: ChallengeParticipantRow[] = [];
  for (const res of batches) {
    if (res.error) {
      throw new HttpError(503, "social_unavailable", "Could not load challenge participants.");
    }
    out.push(...((res.data ?? []) as ChallengeParticipantRow[]));
  }
  return out;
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
    fetchClubMembersChunked(admin, clubIds),
    fetchClubChallengesChunked(admin, clubIds),
  ]);

  const rawChallenges = allChallenges.filter((ch) => !blockedIds.has(ch.created_by));
  const rawParticipants = await fetchChallengeParticipantsChunked(
    admin,
    rawChallenges.map((c) => c.id),
  );

  // Creators need lightweight handle/displayName; members & participants only need visibility counts.
  const creatorIds = [
    ...new Set([
      ...clubs.map((c) => c.creator_profile_id),
      ...rawChallenges.map((ch) => ch.created_by),
    ]),
  ];
  const countOnlyProfileIds = [
    ...new Set([
      ...rawMembers.map((m) => m.profile_id),
      ...rawParticipants.map((p) => p.profile_id),
    ]),
  ].filter((id) => !blockedIds.has(id));

  const [creators, visibleCountIds] = await Promise.all([
    loadVisibleCreatorSummaries(admin, creatorIds, optInCache),
    resolveVisibleProfileIdsStrict(admin, countOnlyProfileIds, optInCache),
  ]);

  const visibleClubs = clubs.filter((club) => creators.has(club.creator_profile_id));
  if (visibleClubs.length === 0) return [];

  const membersByClub = new Map<string, ClubMemberRow[]>();
  for (const member of rawMembers) {
    if (blockedIds.has(member.profile_id) || !visibleCountIds.has(member.profile_id)) continue;
    const list = membersByClub.get(member.club_id) ?? [];
    list.push(member);
    membersByClub.set(member.club_id, list);
  }

  const participantsByChallenge = new Map<string, Set<string>>();
  for (const part of rawParticipants) {
    if (blockedIds.has(part.profile_id) || !visibleCountIds.has(part.profile_id)) continue;
    const set = participantsByChallenge.get(part.challenge_id) ?? new Set<string>();
    set.add(part.profile_id);
    participantsByChallenge.set(part.challenge_id, set);
  }

  const challengesByClub = new Map<string, SocialChallengeView[]>();
  for (const ch of rawChallenges) {
    const creator = creators.get(ch.created_by);
    if (!creator) continue;
    const parts = participantsByChallenge.get(ch.id) ?? new Set<string>();
    const list = challengesByClub.get(ch.club_id) ?? [];
    list.push({
      id: ch.id,
      clubId: ch.club_id,
      title: ch.title,
      summary: ch.summary ?? "",
      metricKind: ch.metric_kind,
      startsOn: ch.starts_on,
      endsOn: ch.ends_on,
      createdByHandle: creator.handle,
      participantCount: parts.size,
      joined: parts.has(viewerProfileId),
      createdAt: ch.created_at,
    });
    challengesByClub.set(ch.club_id, list);
  }

  const result: SocialClubView[] = [];
  for (const club of visibleClubs) {
    const creator = creators.get(club.creator_profile_id);
    if (!creator) continue;
    const members = membersByClub.get(club.id) ?? [];
    const viewerRow = members.find((m) => m.profile_id === viewerProfileId) ?? null;
    const joined = viewerRow !== null;
    if (options.joinedOnly && !joined) continue;

    result.push({
      id: club.id,
      slug: club.slug,
      name: club.name,
      description: club.description ?? "",
      focus: club.focus,
      creatorHandle: creator.handle,
      creatorDisplayName: creator.displayName,
      memberCount: members.length,
      joined,
      viewerRole: viewerRow?.role ?? null,
      challenges: challengesByClub.get(club.id) ?? [],
      createdAt: club.created_at,
    });
  }

  return result;
}

export async function listClubsAndChallenges(
  admin: SupabaseClient,
  viewerProfileId: string,
  options: { q?: string; focus?: ClubFocus; joinedOnly?: boolean } = {},
  seedUserId?: string,
): Promise<SocialClubView[]> {
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);

  let allActiveClubs: ClubRow[];
  try {
    allActiveClubs = await fetchAllRows<ClubRow>((from, to) => {
      let query = admin
        .schema("social")
        .from("clubs")
        .select("id, slug, name, description, focus, creator_profile_id, is_active, created_at, updated_at")
        .eq("is_active", true);
      if (options.focus) query = query.eq("focus", options.focus);
      return query
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);
    });
  } catch {
    throw new HttpError(503, "social_unavailable", "Could not load community clubs.");
  }

  const unblocked = allActiveClubs.filter((club) => !blockedIds.has(club.creator_profile_id));
  if (unblocked.length === 0) return [];

  const q = options.q?.trim().toLowerCase() ?? "";
  const textFiltered = q
    ? unblocked.filter(
        (club) =>
          club.name.toLowerCase().includes(q)
          || club.description.toLowerCase().includes(q)
          || club.slug.toLowerCase().includes(q),
      )
    : unblocked;
  if (textFiltered.length === 0) return [];

  const optInCache = createOptInCache(seedUserId ? [seedUserId] : undefined);
  return hydrateClubViews(admin, textFiltered, viewerProfileId, blockedIds, optInCache, {
    joinedOnly: options.joinedOnly,
  });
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
  const { data, error } = await admin
    .schema("social")
    .from("clubs")
    .select("id, slug, name, description, focus, creator_profile_id, is_active, created_at, updated_at")
    .eq("id", clubId)
    .eq("is_active", true)
    .maybeSingle();

  if (error) {
    throw new HttpError(503, "social_unavailable", "Could not load club.");
  }
  const club = (data ?? null) as ClubRow | null;
  if (!club || blockedIds.has(club.creator_profile_id)) {
    throw new HttpError(404, "club_not_found", "Club not found.");
  }

  const optInCache = existingCache ?? createOptInCache(seedUserId ? [seedUserId] : undefined);
  const visible = await resolveVisibleProfileIdsStrict(admin, [club.creator_profile_id], optInCache);
  if (!visible.has(club.creator_profile_id)) {
    throw new HttpError(404, "club_not_found", "Club not found.");
  }

  return { club, blockedIds, optInCache };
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
    subjectType: "post",
    subjectId: clubId,
    text: [cleanName, cleanDesc].filter(Boolean).join("\n"),
    kind: "post",
    userId: ctx.userId,
  });

  const explicitSlug = input.slug?.trim().toLowerCase();
  const baseSlug = explicitSlug || slugifyClubName(cleanName);
  let candidateSlug = baseSlug;

  const { data: existingSlug, error: slugErr } = await admin
    .schema("social")
    .from("clubs")
    .select("id")
    .eq("slug", candidateSlug)
    .maybeSingle();
  if (slugErr) {
    throw new HttpError(503, "social_unavailable", "Could not verify club slug.");
  }
  if (existingSlug) {
    if (explicitSlug) {
      throw new HttpError(409, "club_slug_taken", "A club with that slug already exists.");
    }
    candidateSlug = withRandomSlugSuffix(baseSlug);
  }

  const nowIso = new Date().toISOString();
  let insertedClub: ClubRow | null = null;
  const maxAttempts = explicitSlug ? 1 : 4;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const { data, error: insertErr } = await admin
      .schema("social")
      .from("clubs")
      .insert({
        id: clubId,
        slug: candidateSlug,
        name: cleanName,
        description: cleanDesc,
        focus: input.focus,
        creator_profile_id: ctx.publicProfileId,
        is_active: true,
        created_at: nowIso,
        updated_at: nowIso,
      })
      .select("id, slug, name, description, focus, creator_profile_id, is_active, created_at, updated_at")
      .single();

    if (!insertErr && data) {
      insertedClub = data as ClubRow;
      break;
    }
    const errCode = (insertErr as { code?: string } | null)?.code;
    if (errCode === "23505") {
      if (explicitSlug) {
        throw new HttpError(409, "club_slug_taken", "A club with that slug already exists.");
      }
      candidateSlug = withRandomSlugSuffix(baseSlug);
      continue;
    }
    throw new HttpError(503, "social_unavailable", "Could not create club.");
  }

  if (!insertedClub) {
    throw new HttpError(409, "club_slug_taken", "A club with that slug already exists.");
  }

  const { error: memberErr } = await admin
    .schema("social")
    .from("club_members")
    .upsert(
      {
        club_id: clubId,
        profile_id: ctx.publicProfileId,
        role: "owner",
        joined_at: nowIso,
      },
      { onConflict: "club_id,profile_id" },
    );
  if (memberErr) {
    throw new HttpError(503, "social_unavailable", "Could not register club owner.");
  }

  return {
    id: insertedClub.id,
    slug: insertedClub.slug,
    name: insertedClub.name,
    description: insertedClub.description ?? "",
    focus: insertedClub.focus,
    creatorHandle: ctx.profile?.handle ?? "",
    creatorDisplayName: ctx.profile?.displayName ?? "",
    memberCount: 1,
    joined: true,
    viewerRole: "owner",
    challenges: [],
    createdAt: insertedClub.created_at,
  };
}

export async function joinClub(
  admin: SupabaseClient,
  viewerProfileId: string,
  clubId: string,
  seedUserId?: string,
): Promise<SocialClubView> {
  const { club, blockedIds, optInCache } = await readVisibleClubOrThrow(
    admin,
    viewerProfileId,
    clubId,
    seedUserId,
  );

  const { data: existing, error: existingErr } = await admin
    .schema("social")
    .from("club_members")
    .select("role")
    .eq("club_id", clubId)
    .eq("profile_id", viewerProfileId)
    .maybeSingle();
  if (existingErr) {
    throw new HttpError(503, "social_unavailable", "Could not check club membership.");
  }

  if (!existing) {
    const { error: upsertErr } = await admin
      .schema("social")
      .from("club_members")
      .upsert(
        {
          club_id: clubId,
          profile_id: viewerProfileId,
          role: "member",
          joined_at: new Date().toISOString(),
        },
        { onConflict: "club_id,profile_id" },
      );
    if (upsertErr) {
      throw new HttpError(503, "social_unavailable", "Could not join club.");
    }
  }

  const views = await hydrateClubViews(admin, [club], viewerProfileId, blockedIds, optInCache);
  const found = views[0];
  if (!found) {
    throw new HttpError(404, "club_not_found", "Club not found.");
  }
  return found;
}

export async function leaveClub(
  admin: SupabaseClient,
  viewerProfileId: string,
  clubId: string,
): Promise<{ clubId: string }> {
  const { error: delErr } = await admin
    .schema("social")
    .from("club_members")
    .delete()
    .eq("club_id", clubId)
    .eq("profile_id", viewerProfileId);
  if (delErr) {
    throw new HttpError(503, "social_unavailable", "Could not leave club.");
  }

  // Exit any challenges belonging to that club; fail loudly on DB errors instead of silent partial state.
  const { data: clubChallenges, error: chErr } = await admin
    .schema("social")
    .from("challenges")
    .select("id")
    .eq("club_id", clubId);
  if (chErr) {
    throw new HttpError(503, "social_unavailable", "Could not clean up club challenge memberships.");
  }

  const challengeIds = ((clubChallenges ?? []) as { id: string }[]).map((c) => c.id);
  for (const batch of chunk(challengeIds, IN_CHUNK_SIZE)) {
    const { error: partDelErr } = await admin
      .schema("social")
      .from("challenge_participants")
      .delete()
      .in("challenge_id", batch)
      .eq("profile_id", viewerProfileId);
    if (partDelErr) {
      throw new HttpError(503, "social_unavailable", "Could not clean up club challenge memberships.");
    }
  }

  return { clubId };
}

export async function createChallenge(
  admin: SupabaseClient,
  ctx: AdultSocialContext & { publicProfileId: string },
  input: {
    clubId: string;
    title: string;
    summary?: string;
    metricKind: ChallengeMetricKind;
    startsOn: string;
    endsOn: string;
  },
): Promise<SocialChallengeView> {
  if (!isCalendarDate(input.startsOn) || !isCalendarDate(input.endsOn) || input.endsOn < input.startsOn) {
    throw new HttpError(
      400,
      "invalid_date_range",
      "Challenge dates must be valid YYYY-MM-DD dates with endsOn on or after startsOn.",
    );
  }

  await readVisibleClubOrThrow(admin, ctx.publicProfileId, input.clubId, ctx.userId);

  const { data: membership, error: memErr } = await admin
    .schema("social")
    .from("club_members")
    .select("role")
    .eq("club_id", input.clubId)
    .eq("profile_id", ctx.publicProfileId)
    .maybeSingle();
  if (memErr) {
    throw new HttpError(503, "social_unavailable", "Could not verify club membership.");
  }
  if (!membership) {
    throw new HttpError(
      403,
      "club_membership_required",
      "Join this club before creating a challenge.",
    );
  }

  const cleanTitle = input.title.trim();
  const cleanSummary = (input.summary ?? "").trim();
  const challengeId = randomUUID();

  await moderateAndAuditText(admin, {
    subjectType: "post",
    subjectId: challengeId,
    text: [cleanTitle, cleanSummary].filter(Boolean).join("\n"),
    kind: "post",
    userId: ctx.userId,
  });

  const nowIso = new Date().toISOString();
  const { data: inserted, error: insertErr } = await admin
    .schema("social")
    .from("challenges")
    .insert({
      id: challengeId,
      club_id: input.clubId,
      title: cleanTitle,
      summary: cleanSummary,
      metric_kind: input.metricKind,
      starts_on: input.startsOn,
      ends_on: input.endsOn,
      created_by: ctx.publicProfileId,
      is_active: true,
      created_at: nowIso,
    })
    .select("id, club_id, title, summary, metric_kind, starts_on, ends_on, created_by, is_active, created_at")
    .single();

  if (insertErr || !inserted) {
    throw new HttpError(503, "social_unavailable", "Could not create challenge.");
  }

  const { error: partErr } = await admin
    .schema("social")
    .from("challenge_participants")
    .upsert(
      {
        challenge_id: challengeId,
        profile_id: ctx.publicProfileId,
        joined_at: nowIso,
      },
      { onConflict: "challenge_id,profile_id" },
    );
  if (partErr) {
    throw new HttpError(503, "social_unavailable", "Could not enroll challenge creator.");
  }

  const row = inserted as ChallengeRow;
  return {
    id: row.id,
    clubId: row.club_id,
    title: row.title,
    summary: row.summary ?? "",
    metricKind: row.metric_kind,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    createdByHandle: ctx.profile?.handle ?? "",
    participantCount: 1,
    joined: true,
    createdAt: row.created_at,
  };
}

export async function joinChallenge(
  admin: SupabaseClient,
  viewerProfileId: string,
  challengeId: string,
  seedUserId?: string,
): Promise<SocialChallengeView> {
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  const { data: challengeData, error: chErr } = await admin
    .schema("social")
    .from("challenges")
    .select("id, club_id, title, summary, metric_kind, starts_on, ends_on, created_by, is_active, created_at")
    .eq("id", challengeId)
    .eq("is_active", true)
    .maybeSingle();

  if (chErr) {
    throw new HttpError(503, "social_unavailable", "Could not load challenge.");
  }
  const challenge = (challengeData ?? null) as ChallengeRow | null;
  if (!challenge || blockedIds.has(challenge.created_by)) {
    throw new HttpError(404, "challenge_not_found", "Challenge not found.");
  }

  const optInCache = createOptInCache(seedUserId ? [seedUserId] : undefined);
  // Verify BOTH the parent club creator AND the challenge creator are visible BEFORE writing any participant row.
  const { club } = await readVisibleClubOrThrow(
    admin,
    viewerProfileId,
    challenge.club_id,
    seedUserId,
    blockedIds,
    optInCache,
  );
  const creatorVisible = await resolveVisibleProfileIdsStrict(admin, [challenge.created_by], optInCache);
  if (!creatorVisible.has(challenge.created_by)) {
    throw new HttpError(404, "challenge_not_found", "Challenge not found.");
  }

  const { data: membership, error: memErr } = await admin
    .schema("social")
    .from("club_members")
    .select("role")
    .eq("club_id", challenge.club_id)
    .eq("profile_id", viewerProfileId)
    .maybeSingle();
  if (memErr) {
    throw new HttpError(503, "social_unavailable", "Could not verify club membership.");
  }
  if (!membership) {
    throw new HttpError(
      403,
      "club_membership_required",
      "Join this club before joining its challenges.",
    );
  }

  const { error: partErr } = await admin
    .schema("social")
    .from("challenge_participants")
    .upsert(
      {
        challenge_id: challengeId,
        profile_id: viewerProfileId,
        joined_at: new Date().toISOString(),
      },
      { onConflict: "challenge_id,profile_id" },
    );
  if (partErr) {
    throw new HttpError(503, "social_unavailable", "Could not join challenge.");
  }

  const clubViews = await hydrateClubViews(admin, [club], viewerProfileId, blockedIds, optInCache);
  const view = clubViews[0]?.challenges.find((c) => c.id === challengeId);
  if (!view) {
    throw new HttpError(404, "challenge_not_found", "Challenge not found.");
  }
  return view;
}

export async function leaveChallenge(
  admin: SupabaseClient,
  viewerProfileId: string,
  challengeId: string,
): Promise<{ challengeId: string }> {
  const { error } = await admin
    .schema("social")
    .from("challenge_participants")
    .delete()
    .eq("challenge_id", challengeId)
    .eq("profile_id", viewerProfileId);
  if (error) {
    throw new HttpError(503, "social_unavailable", "Could not leave challenge.");
  }
  return { challengeId };
}
