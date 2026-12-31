/** JADOS 07a Clubs & Challenges store (service_role only, after requireAdultSocialUser). */
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { chunk, fetchAllRows, fetchByKeyChunks, IN_CHUNK_SIZE } from "@/lib/server/paged-read";
import type { AdultSocialContext } from "@/lib/server/social-auth";
import { countsOfOthers, saveShown, type ShownChoice, withDone, YEAR_DAYS } from "@/lib/server/social-challenges";
import { eventsOf, leaveEvents, partEvents } from "@/lib/server/social-events";
import { listPostsBy } from "@/lib/server/social-lists";
import {createId, createOptInCache, errCodeOf, fail404, fail503, getMutualBlockedIds, moderateAndAuditText,
  mustData, mustOk, pushTo, resolveVisibleProfileIdsStrict, runPaged, soc, socAll, socByKeys, socChunked, type OptInLookupCache,
} from "@/lib/server/social-store";
import { addIsoDays } from "@/lib/server/account-day";
import { isCalendarDate } from "@/lib/server/validate";
import type { ChallengeMetricKind, ClubFocus, ClubMember, ClubMemberRole, SocialChallengeView, SocialClubView, SocialPostView } from "@/lib/social/types";
type ClubRow = {id: string; slug: string; name: string; description: string; focus: ClubFocus;
  creator_profile_id: string; is_active: boolean; created_at: string; updated_at: string;
};
type ClubMemberRow = { club_id: string; profile_id: string; role: ClubMemberRole; joined_at: string };
type ChallengeRow = {id: string; club_id: string; title: string; summary: string; metric_kind: ChallengeMetricKind;
  starts_on: string; ends_on: string; created_by: string; is_active: boolean; created_at: string; target: number | string | null;
};
type ChallengeParticipantRow = { challenge_id: string; profile_id: string; joined_at: string; shares_count: boolean; shares_key: string };
type CreatorSummary = { publicProfileId: string; handle: string; displayName: string };
const CLUB_COLS = "id,slug,name,description,focus,creator_profile_id,is_active,created_at,updated_at";
const CHALLENGE_COLS = "id,club_id,title,summary,metric_kind,starts_on,ends_on,created_by,is_active,created_at,target";
const DEFAULT_CLUB_LIMIT = 100;
const readCreated = async <T>(admin: SupabaseClient, tbl: string, cols: string, id: string, requestId?: string): Promise<T | null> =>
  requestId ? (await mustData(soc(admin, tbl).select(cols).eq("id", id).eq("is_active", true).maybeSingle(),
    "Could not check for an earlier request.") ?? null) as T | null : null;
const clubNotFound = () => fail404("club_not_found", "Club not found.");
const chalNotFound = () => fail404("challenge_not_found", "Challenge not found.");
const upsertMem = (admin: SupabaseClient, tbl: string, row: Record<string, unknown>, conflict: string, msg: string) =>
  mustOk(soc(admin, tbl).upsert(row, { onConflict: conflict }), msg);
const slugify = (input: string) => {
  const base = input.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 42);
  return base.length >= 3 ? base : `club-${base || randomBytes(3).toString("hex")}`;
};
const randomSlug = (base: string) => `${base.slice(0, 41)}-${randomBytes(3).toString("hex")}`;
const clubView = (club: ClubRow, creator: { handle: string; displayName: string },
  memberCount: number, joined: boolean, viewerRole: ClubMemberRole | null, challenges: SocialChallengeView[]): SocialClubView => ({
  id: club.id, slug: club.slug, name: club.name, description: club.description ?? "", focus: club.focus,
  creatorHandle: creator.handle, creatorDisplayName: creator.displayName,
  memberCount, joined, viewerRole, challenges, createdAt: club.created_at,});
const challengeView = (ch: ChallengeRow, createdByHandle: string, participantCount: number, joined: boolean): SocialChallengeView => ({
  id: ch.id, clubId: ch.club_id, title: ch.title, summary: ch.summary ?? "", metricKind: ch.metric_kind,
  startsOn: ch.starts_on, endsOn: ch.ends_on, createdByHandle, participantCount, joined, createdAt: ch.created_at,
  target: ch.target === null || ch.target === undefined ? null : Number(ch.target),});
const moderatePair = (admin: SupabaseClient, id: string, title: string, detail: string, userId: string) => moderateAndAuditText(admin, {
    subjectType: "post", subjectId: id, text: [title, detail].filter(Boolean).join("\n"), kind: "post", userId,});
async function loadVisibleCreatorSummaries(admin: SupabaseClient, profileIds: readonly string[], cache: OptInLookupCache,
): Promise<Map<string, CreatorSummary>> {
  const uniqueIds = [...new Set(profileIds.filter(Boolean))];
  if (!uniqueIds.length) return new Map();
  const visibleList = [...(await resolveVisibleProfileIdsStrict(admin, uniqueIds, cache))];
  if (!visibleList.length) return new Map();
  const rows = await socByKeys<{ public_profile_id: string; handle: string; display_name: string }>(
    admin, "profiles", visibleList, (q, b) => q.select("public_profile_id,handle,display_name").in("public_profile_id", b),
    "Could not load club creator profiles.");
  return new Map(rows.map((r) => [r.public_profile_id, {publicProfileId: r.public_profile_id, handle: r.handle, displayName: r.display_name,
  }]));
}
async function hydrateClubViews(admin: SupabaseClient, clubs: readonly ClubRow[], viewerProfileId: string,
  blockedIds: Set<string>, optInCache: OptInLookupCache, options: { joinedOnly?: boolean } = {}): Promise<SocialClubView[]> {
  if (!clubs.length) return [];
  const clubIds = clubs.map((c) => c.id);
  const [rawMembers, allChallenges] = await Promise.all([socChunked<ClubMemberRow>(admin, "club_members", clubIds, (q, b) =>
      q.select("club_id,profile_id,role,joined_at").in("club_id", b).order("club_id").order("profile_id"),
      "Could not load club memberships."), socChunked<ChallengeRow>(admin, "challenges", clubIds, (q, b) =>
      q.select(CHALLENGE_COLS).in("club_id", b).eq("is_active", true)
        .order("starts_on", { ascending: false }).order("id", { ascending: false }),
      "Could not load club challenges."),]);
  const rawChallenges = allChallenges.filter((ch) => !blockedIds.has(ch.created_by));
  const rawParticipants = await socChunked<ChallengeParticipantRow>(admin, "challenge_participants", rawChallenges.map((c) => c.id),
    (q, b) => q.select("challenge_id,profile_id,joined_at,shares_count,shares_key").in("challenge_id", b).order("challenge_id").order("profile_id"),
    "Could not load challenge participants.");
  const creatorIds = [...new Set([...clubs.map((c) => c.creator_profile_id), ...rawChallenges.map((c) => c.created_by)])];
  const countOnlyIds = [...new Set([...rawMembers.map((m) => m.profile_id), ...rawParticipants.map((p) => p.profile_id)])]
    .filter((id) => !blockedIds.has(id));
  const [creators, visibleCountIds] = await Promise.all([loadVisibleCreatorSummaries(admin, creatorIds, optInCache),
    resolveVisibleProfileIdsStrict(admin, countOnlyIds, optInCache),]);
  const membersByClub = new Map<string, ClubMemberRow[]>();
  for (const m of rawMembers) {
    if (!blockedIds.has(m.profile_id) && visibleCountIds.has(m.profile_id)) pushTo(membersByClub, m.club_id, m);
  }
  const inClub = new Set(rawMembers.map((m) => `${m.club_id} ${m.profile_id}`)), clubOf = new Map(rawChallenges.map((c) => [c.id, c.club_id]));
  const participantsByChallenge = new Map<string, ChallengeParticipantRow[]>();
  for (const p of rawParticipants) {
    if (blockedIds.has(p.profile_id) || !visibleCountIds.has(p.profile_id) || !inClub.has(`${clubOf.get(p.challenge_id)} ${p.profile_id}`)) continue;
    pushTo(participantsByChallenge, p.challenge_id, p);
  }
  const challengesByClub = new Map<string, SocialChallengeView[]>();
  for (const ch of rawChallenges) {
    const creator = creators.get(ch.created_by);
    if (!creator) continue;
    const parts = participantsByChallenge.get(ch.id) ?? [], me = parts.find((p) => p.profile_id === viewerProfileId);
    pushTo(challengesByClub, ch.club_id, { ...challengeView(ch, creator.handle, parts.length, me !== undefined),
      ...(me && { shown: me.shares_count === true, showKey: me.shares_key, othersShown: parts.filter((p) => p !== me && p.shares_count === true).length }) });
  }
  return clubs.flatMap((club) => {
    const creator = creators.get(club.creator_profile_id);
    if (!creator) return [];
    const members = membersByClub.get(club.id) ?? [];
    const viewerRow = members.find((m) => m.profile_id === viewerProfileId) ?? null;
    if (options.joinedOnly && !viewerRow) return [];
    // Who started a challenge is in the club, and only its members know who is.
    const challenges = (challengesByClub.get(club.id) ?? []).map((c) =>
      (viewerRow || c.createdByHandle === creator.handle ? c : { ...c, createdByHandle: "" }));
    return [clubView(club, creator, members.length, viewerRow !== null, viewerRow?.role ?? null, challenges)];
  });
}
/** Newest first, then by id. */
const byNewest = (a: Pick<ClubRow, "created_at" | "id">, b: Pick<ClubRow, "created_at" | "id">) =>
  b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id);
/** `next` names the last club of this page, so a club that leaves the list does not shift the next page. It is taken
 *  before clubs of hidden creators are left out, so a short page is not always the last. */
export async function listClubsAndChallenges(admin: SupabaseClient, viewerProfileId: string,
  options: { q?: string; focus?: ClubFocus; joinedOnly?: boolean; limit?: number; after?: string } = {}, seedUserId?: string,
): Promise<{ clubs: SocialClubView[]; next: string | null }> {
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  const limit = Math.max(1, Math.min(DEFAULT_CLUB_LIMIT, Math.floor(options.limit ?? DEFAULT_CLUB_LIMIT)));
  const [afterAt, afterId] = options.after?.split("|") ?? [];
  let joinedIds: string[] | null = null;
  if (options.joinedOnly) {
    const rows = await socAll<{ club_id: string }>(admin, "club_members",
      (q) => q.select("club_id").eq("profile_id", viewerProfileId).order("club_id"), "Could not load club memberships.");
    joinedIds = rows.map((m) => m.club_id);
    if (!joinedIds.length) return { clubs: [], next: null };
  }
  const q = options.q?.trim().toLowerCase() ?? "";
  const pushQ = q.length > 0 && !/[(),*"]/.test(q);
  const pattern = pushQ ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : "";
  const clubs = await runPaged(() => {
    const base = () => {
      let query = soc(admin, "clubs").select(CLUB_COLS).eq("is_active", true);
      if (options.focus) query = query.eq("focus", options.focus);
      if (pushQ) query = query.or(`name.ilike.${pattern},description.ilike.${pattern},slug.ilike.${pattern}`);
      return query.order("created_at", { ascending: false }).order("id", { ascending: false });
    };
    return joinedIds ? fetchByKeyChunks<string, ClubRow>(joinedIds, (batch) => base().in("id", batch))
      : fetchAllRows<ClubRow>((from, to) => base().range(from, to));
  }, "Could not load community clubs.");
  const matching = clubs.filter((club) => !blockedIds.has(club.creator_profile_id))
    .filter((c) => !q || pushQ || c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)
      || c.slug.toLowerCase().includes(q))
    .filter((c) => !afterId || byNewest(c, { created_at: afterAt, id: afterId }) > 0)
    .sort(byNewest);
  const page = matching.slice(0, limit), last = page.at(-1);
  const next = last && matching.length > limit ? `${last.created_at}|${last.id}` : null;
  if (!page.length) return { clubs: [], next };
  return { next, clubs: await hydrateClubViews(admin, page, viewerProfileId, blockedIds,
    createOptInCache(seedUserId ? [seedUserId] : undefined), { joinedOnly: options.joinedOnly }) };
}
export async function readVisibleClubOrThrow(admin: SupabaseClient, viewerProfileId: string, club: string | { slug: string },
  seedUserId?: string, existingBlocked?: Set<string>, existingCache?: OptInLookupCache,
): Promise<{ club: ClubRow; blockedIds: Set<string>; optInCache: OptInLookupCache }> {
  const [column, value] = typeof club === "string" ? ["id", club] : ["slug", club.slug];
  const blockedIds = existingBlocked ?? await getMutualBlockedIds(admin, viewerProfileId);
  const row = (await mustData(soc(admin, "clubs").select(CLUB_COLS).eq(column, value).eq("is_active", true).maybeSingle(),
    "Could not load club.") ?? null) as ClubRow | null;
  if (!row || blockedIds.has(row.creator_profile_id)) throw clubNotFound();
  const optInCache = existingCache ?? createOptInCache(seedUserId ? [seedUserId] : undefined);
  if (!(await resolveVisibleProfileIdsStrict(admin, [row.creator_profile_id], optInCache)).has(row.creator_profile_id)) {
    throw clubNotFound();
  }
  return { club: row, blockedIds, optInCache };
}
const MOST_NAMES = 50, MOST_AUTHORS = 3 * IN_CHUNK_SIZE;
/** One club by the name in its link: what anyone may know, and for its members who is in it and what they post. The owner comes first,
 *  then the newest members. Blocked people and people who left Community are in neither part. */
export async function readClubPage(admin: SupabaseClient, viewerProfileId: string, slug: string, page: { cursor?: string; limit?: number },
  userId: string): Promise<{ items: SocialPostView[]; nextCursor: string | null; club?: SocialClubView; members?: ClubMember[] }> {
  const { club, blockedIds, optInCache } = await readVisibleClubOrThrow(admin, viewerProfileId, { slug }, userId);
  const rows = await socAll<ClubMemberRow>(admin, "club_members", (q) =>
    q.select("club_id,profile_id,role,joined_at").eq("club_id", club.id).order("profile_id"), "Could not load club memberships.");
  const isMember = rows.some((m) => m.profile_id === viewerProfileId);
  const [view] = page.cursor ? [] : await hydrateClubViews(admin, [club], viewerProfileId, blockedIds, optInCache);
  if (!page.cursor && !view) throw clubNotFound();
  if (!isMember) return { items: [], nextCursor: null, ...(view && { club: view, members: [] }) };
  const visible = await resolveVisibleProfileIdsStrict(admin, rows.map((m) => m.profile_id).filter((id) => !blockedIds.has(id)), optInCache);
  const inside = rows.filter((m) => visible.has(m.profile_id))
    .sort((a, b) => Number(b.role === "owner") - Number(a.role === "owner") || b.joined_at.localeCompare(a.joined_at));
  const [posts, names, challenges, events] = await Promise.all([
    listPostsBy(admin, viewerProfileId, inside.slice(0, MOST_AUTHORS).map((m) => m.profile_id), page),
    view ? loadVisibleCreatorSummaries(admin, inside.slice(0, MOST_NAMES).map((m) => m.profile_id), optInCache) : null,
    view ? withDone(admin, userId, view.challenges) : [],
    view ? eventsOf(admin, { profileId: viewerProfileId, blockedIds, optInCache }, club).catch(() => null) : [],
  ]);
  const members = inside.slice(0, MOST_NAMES).flatMap((m) => { const who = names?.get(m.profile_id); return who ? [{ ...who, role: m.role }] : []; });
  return { ...posts, ...(view && { club: { ...view, challenges, events }, members }) };
}
export async function requireClubMembership(admin: SupabaseClient, clubId: string, profileId: string, message: string): Promise<void> {
  const data = await mustData(soc(admin, "club_members").select("role").eq("club_id", clubId).eq("profile_id", profileId).maybeSingle(),
    "Could not verify club membership.");
  if (!data) throw new HttpError(403, "club_membership_required", message);
}
export async function createClub(admin: SupabaseClient, ctx: AdultSocialContext & { publicProfileId: string },
  input: { name: string; description?: string; focus: ClubFocus; slug?: string; requestId?: string }): Promise<SocialClubView> {
  const [cleanName, cleanDesc] = [input.name.trim(), (input.description ?? "").trim()];
  const clubId = await createId("club", ctx.publicProfileId, input.requestId);
  const readSaved = () => readCreated<ClubRow>(admin, "clubs", CLUB_COLS, clubId, input.requestId);
  let club = await readSaved();
  let repeated = club !== null;
  if (!club) {
    await moderatePair(admin, clubId, cleanName, cleanDesc, ctx.userId);
    const explicitSlug = input.slug?.trim().toLowerCase();
    const baseSlug = explicitSlug || slugify(cleanName);
    let candidateSlug = baseSlug;
    const taken = () => new HttpError(409, "club_slug_taken", "A club with that slug already exists.");
    if (await mustData(soc(admin, "clubs").select("id").eq("slug", candidateSlug).maybeSingle(), "Could not verify club slug.")) {
      if (explicitSlug) throw taken();
      candidateSlug = randomSlug(baseSlug);
    }
    const nowIso = new Date().toISOString();
    for (let attempt = 0; !club && attempt < (explicitSlug ? 1 : 4); attempt += 1) {
      const { data, error } = await soc(admin, "clubs").insert({id: clubId, slug: candidateSlug, name: cleanName, description: cleanDesc,
        focus: input.focus, creator_profile_id: ctx.publicProfileId, is_active: true, created_at: nowIso, updated_at: nowIso,
      }).select(CLUB_COLS).single();
      if (!error && data) club = data as ClubRow;
      else if (errCodeOf(error) !== "23505") throw fail503("Could not create club.");
      else { club = await readSaved(); repeated = club !== null; candidateSlug = randomSlug(baseSlug); }
    }
    if (!club) throw taken();
  }
  // Also for a repeated request: the first one may have saved the club and then failed here.
  await upsertMem(admin, "club_members", { club_id: clubId, profile_id: ctx.publicProfileId, role: "owner", joined_at: club.created_at },
    "club_id,profile_id", "Could not register club owner.");
  // A repeated request can find a club that people have joined since.
  if (repeated) {
    try {
      const [found] = await hydrateClubViews(admin, [club], ctx.publicProfileId, await getMutualBlockedIds(admin, ctx.publicProfileId),
        createOptInCache([ctx.userId]));
      if (found) return found;
    } catch { /* The club is saved, so a failed count must not fail the create. */ }
  }
  return clubView(club, { handle: ctx.profile?.handle ?? "", displayName: ctx.profile?.displayName ?? "" }, 1, true, "owner", []);
}
export async function joinClub(admin: SupabaseClient, viewerProfileId: string, clubId: string, seedUserId?: string,
): Promise<SocialClubView> {
  const { club, blockedIds, optInCache } = await readVisibleClubOrThrow(admin, viewerProfileId, clubId, seedUserId);
  const existing = await mustData(soc(admin, "club_members").select("role").eq("club_id", clubId)
    .eq("profile_id", viewerProfileId).maybeSingle(), "Could not check club membership.");
  if (!existing) {
    await upsertMem(admin, "club_members", { club_id: clubId, profile_id: viewerProfileId, role: "member",
      joined_at: new Date().toISOString() }, "club_id,profile_id", "Could not join club.");
    // A block that was saved since the check above has looked for this membership too early to end it.
    if ((await getMutualBlockedIds(admin, viewerProfileId)).has(club.creator_profile_id)) {
      await leaveClub(admin, viewerProfileId, clubId);
      throw clubNotFound();
    }
  }
  const found = (await hydrateClubViews(admin, [club], viewerProfileId, blockedIds, optInCache))[0];
  if (!found) throw clubNotFound();
  return found;
}
/** Takes someone out of a club, its challenges and its events. Those come first: who is half out must not be seen there by the others. */
export async function leaveClub(admin: SupabaseClient, viewerProfileId: string, clubId: string): Promise<{ clubId: string }> {
  const clubChallenges = await socAll<{ id: string }>(admin, "challenges",
    (q) => q.select("id").eq("club_id", clubId).order("id"), "Could not clean up club challenge memberships.");
  for (const batch of chunk(clubChallenges.map((c) => c.id), IN_CHUNK_SIZE)) {
    await mustOk(soc(admin, "challenge_participants").delete().in("challenge_id", batch).eq("profile_id", viewerProfileId),
      "Could not clean up club challenge memberships.");
  }
  await leaveEvents(admin, viewerProfileId, clubId);
  await mustOk(soc(admin, "club_members").delete().eq("club_id", clubId).eq("profile_id", viewerProfileId), "Could not leave club.");
  return { clubId };
}
/** After a block, each of the two is out of the other's clubs, challenges and events. Those are closed to them from then on, so they could not
 *  leave them any more, while the people inside would still see their name and what they show. `left` names the clubs that `viewer` left. */
export async function partClubTies(admin: SupabaseClient, viewer: string, blocked: string): Promise<{ left: string[] }> {
  const pair = [viewer, blocked], failed = "The block is saved, but not everything could be cleaned up. Block them again.";
  const other = (id: string) => (id === viewer ? blocked : viewer);
  let left: string[] = [];
  const [clubs, challenges] = await Promise.all([
    socAll<{ id: string; name: string; creator_profile_id: string }>(admin, "clubs", (q) => q.select("id,name,creator_profile_id").in("creator_profile_id", pair).order("id"), failed),
    socAll<{ id: string; created_by: string }>(admin, "challenges", (q) => q.select("id,created_by").in("created_by", pair).order("id"), failed)]);
  for (const owner of pair) {
    for (const batch of chunk(challenges.filter((c) => c.created_by === owner).map((c) => c.id), IN_CHUNK_SIZE)) {
      await mustOk(soc(admin, "challenge_participants").delete().in("challenge_id", batch).eq("profile_id", other(owner)), failed);
    }
    await partEvents(admin, owner, other(owner), failed);
    const inside = await socByKeys<{ club_id: string }>(admin, "club_members", clubs.filter((c) => c.creator_profile_id === owner).map((c) => c.id), (q, ids) =>
      q.select("club_id").in("club_id", ids).eq("profile_id", other(owner)), failed);
    for (const { club_id } of inside) await leaveClub(admin, other(owner), club_id);
    if (owner === blocked) left = clubs.filter((c) => inside.some((m) => m.club_id === c.id)).map((c) => c.name);
  }
  return { left };
}
export async function createChallenge(admin: SupabaseClient, ctx: AdultSocialContext & { publicProfileId: string },
  input: { clubId: string; title: string; summary?: string; metricKind: ChallengeMetricKind; startsOn: string; endsOn: string;
    target?: number; requestId?: string },
): Promise<SocialChallengeView> {
  if (!isCalendarDate(input.startsOn) || !isCalendarDate(input.endsOn) || input.endsOn < input.startsOn) {
    throw new HttpError(400, "invalid_date_range", "Challenge dates must be valid YYYY-MM-DD dates with endsOn on or after startsOn.");
  }
  const days = Math.round((Date.parse(input.endsOn) - Date.parse(input.startsOn)) / 86_400_000) + 1, today = new Date().toISOString().slice(0, 10);
  if (days > YEAR_DAYS) throw new HttpError(400, "invalid_date_range", "A challenge can last a year at most.");
  // One day of room, because the day of the person who creates it can be a day off from the one here.
  if (input.endsOn < addIsoDays(today, -1)) throw new HttpError(400, "invalid_date_range", "This challenge would be over already. Choose a later end.");
  if (input.startsOn > addIsoDays(today, YEAR_DAYS)) throw new HttpError(400, "invalid_date_range", "Choose a start within a year from now.");
  if (input.metricKind === "consistency_learning" && (input.target ?? 0) > days) {
    throw new HttpError(400, "invalid_target", `This challenge has ${days} ${days === 1 ? "day" : "days"}. Choose a goal of that many days or fewer.`);
  }
  const { club, blockedIds, optInCache } = await readVisibleClubOrThrow(admin, ctx.publicProfileId, input.clubId, ctx.userId);
  await requireClubMembership(admin, input.clubId, ctx.publicProfileId, "Join this club before creating a challenge.");
  const [cleanTitle, cleanSummary] = [input.title.trim(), (input.summary ?? "").trim()];
  const challengeId = await createId("challenge", ctx.publicProfileId, input.requestId);
  const readSaved = () => readCreated<ChallengeRow>(admin, "challenges", CHALLENGE_COLS, challengeId, input.requestId);
  let challenge = await readSaved();
  if (!challenge) {
    await moderatePair(admin, challengeId, cleanTitle, cleanSummary, ctx.userId);
    const { data, error } = await soc(admin, "challenges").insert({
      id: challengeId, club_id: input.clubId, title: cleanTitle, summary: cleanSummary, metric_kind: input.metricKind,
      starts_on: input.startsOn, ends_on: input.endsOn, created_by: ctx.publicProfileId, is_active: true, target: input.target ?? null,
      created_at: new Date().toISOString(),
    }).select(CHALLENGE_COLS).single();
    challenge = !error ? data as ChallengeRow | null : errCodeOf(error) === "23505" ? await readSaved() : null;
  }
  if (!challenge) throw fail503("Could not create challenge.");
  await upsertMem(admin, "challenge_participants",
    { challenge_id: challengeId, profile_id: ctx.publicProfileId, joined_at: challenge.created_at },
    "challenge_id,profile_id", "Could not enroll challenge creator.");
  // The challenge is saved, so what cannot be read here must not fail the create.
  const view = await readChallengeView(admin, club, challengeId, ctx.publicProfileId, ctx.userId, blockedIds, optInCache).catch(() => undefined);
  return view ?? challengeView(challenge, ctx.profile?.handle ?? "", 1, true);
}
/** A challenge that this member of its club may see. */
async function enterChallenge(admin: SupabaseClient, viewerProfileId: string, challengeId: string, userId: string, message: string) {
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  const challenge = (await mustData(soc(admin, "challenges").select(CHALLENGE_COLS).eq("id", challengeId)
    .eq("is_active", true).maybeSingle(), "Could not load challenge.") ?? null) as ChallengeRow | null;
  if (!challenge || blockedIds.has(challenge.created_by)) throw chalNotFound();
  const optInCache = createOptInCache([userId]);
  const { club } = await readVisibleClubOrThrow(admin, viewerProfileId, challenge.club_id, userId, blockedIds, optInCache);
  if (!(await resolveVisibleProfileIdsStrict(admin, [challenge.created_by], optInCache)).has(challenge.created_by)) throw chalNotFound();
  await requireClubMembership(admin, challenge.club_id, viewerProfileId, message);
  return { challenge, club, blockedIds, optInCache };
}
/** One challenge the way the page of its club shows it. */
async function readChallengeView(admin: SupabaseClient, club: ClubRow, challengeId: string, viewerProfileId: string, userId: string,
  blockedIds: Set<string>, optInCache: OptInLookupCache): Promise<SocialChallengeView | undefined> {
  const [found] = await hydrateClubViews(admin, [club], viewerProfileId, blockedIds, optInCache);
  return (await withDone(admin, userId, found?.challenges.filter((c) => c.id === challengeId) ?? []))[0];
}
export async function joinChallenge(admin: SupabaseClient, viewerProfileId: string, challengeId: string, userId: string,
): Promise<SocialChallengeView> {
  const { club, blockedIds, optInCache } = await enterChallenge(admin, viewerProfileId, challengeId, userId, "Join this club before joining its challenges.");
  await upsertMem(admin, "challenge_participants", { challenge_id: challengeId, profile_id: viewerProfileId,
    joined_at: new Date().toISOString() }, "challenge_id,profile_id", "Could not join challenge.");
  const view = await readChallengeView(admin, club, challengeId, viewerProfileId, userId, blockedIds, optInCache);
  if (!view) throw chalNotFound();
  return view;
}
/** Nothing is read after the choice is saved, so an answer always says what is saved. Hiding is possible always, also when a block or
 *  leaving the club has closed the challenge to this person. Showing holds only while no other choice came after the one that `key` is of. */
export async function setCountShown(admin: SupabaseClient, viewerProfileId: string, challengeId: string, userId: string, choice: ShownChoice) {
  if (choice.shown) await enterChallenge(admin, viewerProfileId, challengeId, userId, "Join this club first.");
  const key = await saveShown(admin, viewerProfileId, challengeId, choice);
  if (key === null && choice.shown) {
    const inIt = await mustData(soc(admin, "challenge_participants").select("profile_id").eq("challenge_id", challengeId)
      .eq("profile_id", viewerProfileId).maybeSingle(), "Could not save that. Try again.");
    throw inIt ? new HttpError(409, "count_changed", "You changed this in the meantime. Open the club again to see how it stands.")
      : new HttpError(409, "not_in_challenge", "Join this challenge first.");
  }
  return { ok: true, shown: choice.shown, showKey: key };
}
export async function readChallengeCounts(admin: SupabaseClient, viewerProfileId: string, challengeId: string, userId: string) {
  const { challenge, club, blockedIds, optInCache } = await enterChallenge(admin, viewerProfileId, challengeId, userId, "Join this club first.");
  return countsOfOthers(admin, viewerProfileId, challengeView(challenge, "", 0, true), [club.creator_profile_id, challenge.created_by], blockedIds, optInCache);
}
export async function leaveChallenge(
  admin: SupabaseClient, viewerProfileId: string, challengeId: string,
): Promise<{ challengeId: string }> {
  await mustOk(soc(admin, "challenge_participants").delete().eq("challenge_id", challengeId).eq("profile_id", viewerProfileId),
    "Could not leave challenge.");
  return { challengeId };
}
