/** A member's own lists (saved, liked, hidden, blocked), and the people of Community: one person's posts, a search, a follow. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { blockProfile, createOptInCache, fail404, followProfile, getMutualBlockedIds, getViewerFollowedIds, hydrateProfiles,
  loadVisibleHandle, mustData, mustOk, readVisiblePosts, resolveVisibleProfileIdsStrict, soc, socAll, socByKeys } from "@/lib/server/social-store";
import type { BlockedPerson, SocialPostView, SocialProfilePublic } from "@/lib/social/types";

const MARKS = { saved: "save_recipe", liked: "like", hidden: "not_interested" } as const;
export type PostList = keyof typeof MARKS;
export const isPostList = (v: string): v is PostList => Object.hasOwn(MARKS, v);
type Place = { created_at: string; post_id: string };
type Mark = Place & { kind: string };
type Page = { items: SocialPostView[]; nextCursor: string | null };

const cursorOf = (m: Place): string => Buffer.from(`${m.created_at}|${m.post_id}`).toString("base64url");
function readCursor(raw: string): Place {
  const [created_at, post_id, more] = Buffer.from(raw, "base64url").toString("utf8").split("|");
  if (more !== undefined || !/^[0-9a-f-]{36}$/i.test(post_id ?? "") || !/^\d{4}-\d{2}-\d{2}T/.test(created_at) || !Date.parse(created_at)) {
    throw new HttpError(400, "invalid_cursor", "Invalid list cursor.");
  }
  return { created_at, post_id };
}
const newestFirst = (a: Place, b: Place): number =>
  Date.parse(b.created_at) - Date.parse(a.created_at) || (a.post_id < b.post_id ? 1 : a.post_id > b.post_id ? -1 : 0);

/** One page of the posts at these places, newest place first. A post that this viewer may not see takes no room on it. */
async function pageOf(admin: SupabaseClient, viewerId: string, places: readonly Place[], cursor: string | undefined, limit: number): Promise<Page> {
  const after = cursor ? readCursor(cursor) : null;
  const marks = places.filter((r) => !after || newestFirst(after, r) < 0).sort(newestFirst);
  const items: SocialPostView[] = [];
  let read = 0;
  while (items.length < limit && read < marks.length) {
    const batch = marks.slice(read, read + limit);
    const posts = new Map((await readVisiblePosts(admin, viewerId, batch.map((m) => m.post_id))).map((p) => [p.id, p]));
    for (const mark of batch) {
      if (items.length === limit) break;
      read += 1;
      const post = posts.get(mark.post_id);
      if (post) items.push(post);
    }
  }
  return { items, nextCursor: read < marks.length ? cursorOf(marks[read - 1]) : null };
}
const readMarks = (admin: SupabaseClient, viewerId: string, kinds: string[]) => socAll<Mark>(admin, "post_reactions", (q) =>
  q.select("post_id,kind,created_at").eq("viewer_profile_id", viewerId).in("kind", kinds).order("post_id").order("kind"), "Could not load your list.");

/** The newest mark first. A post that was taken down, reported by the viewer or written by a blocked person is left out,
 *  and a hidden post is in the hidden list only. */
export async function listMarkedPosts(
  admin: SupabaseClient, viewerId: string, list: PostList, { cursor, limit = 20 }: { cursor?: string; limit?: number },
): Promise<Page> {
  const rows = await readMarks(admin, viewerId, [MARKS[list], "report", "not_interested"]);
  const away = new Set(rows.filter((r) => r.kind !== MARKS[list]).map((r) => r.post_id));
  return pageOf(admin, viewerId, rows.filter((r) => r.kind === MARKS[list] && !away.has(r.post_id)), cursor, limit);
}

const noPerson = () => fail404("profile_not_found", "This profile is not here any more.");
const findPerson = async (admin: SupabaseClient, viewerId: string, handle: string) => {
  const row = /^[a-z0-9_]{3,24}$/i.test(handle.trim()) ? await loadVisibleHandle(admin, viewerId, handle, undefined, createOptInCache()) : null;
  if (!row) throw noPerson();
  return row.public_profile_id;
};
async function readPerson(admin: SupabaseClient, viewerId: string, id: string): Promise<SocialProfilePublic> {
  const person = (await hydrateProfiles(admin, [id], viewerId)).get(id);
  if (!person) throw noPerson();
  return person;
}

/** One person's posts, newest first, without those the viewer reported or hid. The first page also says who it is. */
export async function listPostsOf(
  admin: SupabaseClient, viewerId: string, handle: string, { cursor, limit = 20 }: { cursor?: string; limit?: number },
): Promise<Page & { person?: SocialProfilePublic }> {
  const id = await findPerson(admin, viewerId, handle);
  const [posts, away, person] = await Promise.all([
    socAll<{ id: string; created_at: string }>(admin, "posts", (q) =>
      q.select("id,created_at").eq("author_profile_id", id).eq("status", "published").order("id"), "Could not load posts."),
    readMarks(admin, viewerId, ["report", "not_interested"]),
    cursor ? undefined : readPerson(admin, viewerId, id),
  ]);
  const gone = new Set(away.map((r) => r.post_id));
  const places = posts.filter((p) => !gone.has(p.id)).map((p) => ({ post_id: p.id, created_at: p.created_at }));
  return { ...await pageOf(admin, viewerId, places, cursor, limit), ...(person && { person }) };
}

const MOST_PEOPLE = 20;
/** People by handle or name, or the ones the viewer follows when nothing is typed. The viewer and blocked people are left out. */
export async function findPeople(admin: SupabaseClient, viewerId: string, typed: string): Promise<SocialProfilePublic[]> {
  const q = typed.trim().replace(/^@/, "").toLowerCase(), like = q.replace(/[\\%_]/g, "\\$&");
  type Row = { public_profile_id: string; handle: string };
  const named = async (column: "handle" | "display_name", pattern: string) => (await mustData(soc(admin, "profiles")
    .select("public_profile_id,handle").eq("is_active", true).eq("is_adult", true).ilike(column, pattern).order("handle").limit(100),
    "Could not search for people.") ?? []) as Row[];
  const [blocked, rows] = await Promise.all([
    getMutualBlockedIds(admin, viewerId),
    q ? Promise.all([named("handle", `${like}%`), named("display_name", `%${like}%`)]).then((r) => r.flat())
      : getViewerFollowedIds(admin, viewerId).then((ids) => [...ids].map((id) => ({ public_profile_id: id, handle: "" }))),
  ]);
  const ids = [...new Set(rows.map((r) => r.public_profile_id))].filter((id) => id !== viewerId && !blocked.has(id));
  const visible = await resolveVisibleProfileIdsStrict(admin, ids);
  const people = await hydrateProfiles(admin, ids.filter((id) => visible.has(id)).slice(0, q ? MOST_PEOPLE : 200), viewerId);
  // The typed handle itself, then handles that start with it, then names.
  const rank = (p: SocialProfilePublic) => (p.handle === q ? 0 : p.handle.startsWith(q) ? 1 : 2);
  return [...people.values()].sort((a, b) => rank(a) - rank(b) || a.handle.localeCompare(b.handle));
}

export type PersonAction = "follow" | "unfollow" | "block";
/** The same as from a post, for a person whose posts are not at hand. */
export async function actOnPerson(admin: SupabaseClient, viewerId: string, handle: string, action: PersonAction): Promise<{ ok: true; profileId: string }> {
  const id = await findPerson(admin, viewerId, handle);
  if (action === "block") await blockProfile(admin, viewerId, id);
  else await followProfile(admin, viewerId, id, action === "follow");
  return { ok: true, profileId: id };
}

/** Only the people this member blocked. Who blocked them is never shown. A person who left has no name here. */
export async function listBlockedPeople(admin: SupabaseClient, viewerId: string): Promise<BlockedPerson[]> {
  const rows = await socAll<{ blocked_profile_id: string; created_at: string }>(admin, "blocks", (q) =>
    q.select("blocked_profile_id,created_at").eq("blocker_profile_id", viewerId).order("blocked_profile_id"), "Could not load blocked accounts.");
  if (!rows.length) return [];
  const ids = rows.map((r) => r.blocked_profile_id);
  const [visible, profiles] = await Promise.all([
    resolveVisibleProfileIdsStrict(admin, ids),
    socByKeys<{ public_profile_id: string; handle: string; display_name: string }>(admin, "profiles", ids,
      (q, b) => q.select("public_profile_id,handle,display_name").in("public_profile_id", b), "Could not load blocked accounts."),
  ]);
  const byId = new Map(profiles.map((p) => [p.public_profile_id, p]));
  return rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).map(({ blocked_profile_id: id }) => {
    const person = visible.has(id) ? byId.get(id) : undefined;
    return { publicProfileId: id, handle: person?.handle ?? null, displayName: person?.display_name ?? null };
  });
}

/** Takes back the member's own block only. A block from the other side stays. */
export async function unblockPerson(admin: SupabaseClient, viewerId: string, profileId: string): Promise<void> {
  await mustOk(soc(admin, "blocks").delete().eq("blocker_profile_id", viewerId).eq("blocked_profile_id", profileId),
    "Could not unblock account.");
}
