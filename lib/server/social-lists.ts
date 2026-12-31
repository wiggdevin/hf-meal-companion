/** A member's own lists (saved, liked, hidden, blocked), and the people of Community: one person's posts, a search, a follow. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { chunk, IN_CHUNK_SIZE } from "@/lib/server/paged-read";
import { assertOptIn, blockProfile, createOptInCache, fail404, followProfile, getMutualBlockedIds, getViewerFollowedIds, hydrateProfiles,
  loadVisibleHandle, mustData, mustOk, readVisiblePosts, resolveVisibleProfileIdsStrict, soc, socAll, socByKeys } from "@/lib/server/social-store";
import type { BlockedPerson, FoundPerson, SocialPostView, SocialProfilePublic } from "@/lib/social/types";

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
async function pageOf(admin: SupabaseClient, viewerId: string, places: readonly Place[], cursor: string | undefined, limit: number,
  author?: SocialProfilePublic): Promise<Page> {
  const after = cursor ? readCursor(cursor) : null;
  const marks = places.filter((r) => !after || newestFirst(after, r) < 0).sort(newestFirst);
  const items: SocialPostView[] = [], known = author && new Map([[author.publicProfileId, author]]);
  let read = 0;
  while (items.length < limit && read < marks.length) {
    const batch = marks.slice(read, read + limit);
    const posts = new Map((await readVisiblePosts(admin, viewerId, batch.map((m) => m.post_id), known)).map((p) => [p.id, p]));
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
  const cache = createOptInCache(), person = (await hydrateProfiles(admin, [id], viewerId, cache)).get(id);
  assertOptIn(cache);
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
    readPerson(admin, viewerId, id),
  ]);
  const gone = new Set(away.map((r) => r.post_id));
  const places = posts.filter((p) => !gone.has(p.id)).map((p) => ({ post_id: p.id, created_at: p.created_at }));
  return { ...await pageOf(admin, viewerId, places, cursor, limit, person), ...(!cursor && { person }) };
}

const NEWEST = 200;
/** The posts of several people, newest first, without those the viewer reported or hid. Each page reads only the newest posts before the cursor.
 *  The caller has checked that the viewer may see these people. */
export async function listPostsBy(
  admin: SupabaseClient, viewerId: string, authorIds: readonly string[], { cursor, limit = 20 }: { cursor?: string; limit?: number },
): Promise<Page> {
  const after = cursor ? readCursor(cursor) : null;
  const [parts, away] = await Promise.all([
    Promise.all(chunk(authorIds, IN_CHUNK_SIZE).map(async (ids) => {
      let q = soc(admin, "posts").select("id,created_at").in("author_profile_id", ids).eq("status", "published");
      // The database holds a finer time than the comparison below, so the whole millisecond of the cursor is read again.
      if (after) q = q.lte("created_at", new Date(Date.parse(after.created_at) + 1).toISOString());
      const rows = (await mustData(q.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(NEWEST),
        "Could not load posts.") ?? []) as { id: string; created_at: string }[];
      return rows.map((p) => ({ post_id: p.id, created_at: p.created_at }));
    })),
    readMarks(admin, viewerId, ["report", "not_interested"]),
  ]);
  // A part that is full has older posts that were not read, so nothing older than its last one counts on this page.
  const ends = parts.filter((p) => p.length === NEWEST).map((p) => p[NEWEST - 1]).sort(newestFirst), gone = new Set(away.map((r) => r.post_id));
  const places = parts.flat().filter((p) => !gone.has(p.post_id) && (!ends[0] || newestFirst(p, ends[0]) <= 0));
  const page = await pageOf(admin, viewerId, places, cursor, limit);
  const next = page.nextCursor ?? (ends[0] ? cursorOf(ends[0]) : null);
  return { ...page, nextCursor: next === cursor ? null : next };
}

const MOST_PEOPLE = 20, MOST_FOLLOWED = 200, ROWS = 100, MOST_ROUNDS = 5;
type PersonRow = { public_profile_id: string; handle: string; display_name: string; city: string | null };
const PERSON_COLS = "public_profile_id,handle,display_name,city";
/** People by handle or name, or the ones the viewer follows when nothing is typed. The viewer and blocked people are left out.
 *  `more` says that this is not everybody. */
export async function findPeople(admin: SupabaseClient, viewerId: string, typed: string): Promise<{ people: FoundPerson[]; more: boolean }> {
  const q = typed.trim().replace(/^@/, "").toLowerCase();
  const [blocked, followed] = await Promise.all([getMutualBlockedIds(admin, viewerId), getViewerFollowedIds(admin, viewerId)]);
  const cache = createOptInCache(), seen = new Set([viewerId, ...blocked]), found: PersonRow[] = [];
  const keep = async (rows: readonly PersonRow[]) => {
    const fresh = rows.filter((r) => !seen.has(r.public_profile_id) && seen.add(r.public_profile_id));
    const visible = await resolveVisibleProfileIdsStrict(admin, fresh.map((r) => r.public_profile_id), cache);
    found.push(...fresh.filter((r) => visible.has(r.public_profile_id)));
  };
  let more = false;
  if (!q) {
    await keep(await socByKeys<PersonRow>(admin, "profiles", [...followed],
      (query, b) => query.select(PERSON_COLS).in("public_profile_id", b), "Could not load the people you follow."));
  } else {
    // PostgREST reads * as %, also behind a backslash. So the database takes any letter there, and the text is compared again here.
    const like = q.replace(/[\\%_]/g, "\\$&").replace(/\*/g, "_");
    const fits = (r: PersonRow) => !q.includes("*") || r.handle.startsWith(q) || r.display_name.toLowerCase().includes(q);
    let open: ["handle" | "display_name", string][] = [["display_name", like], ["handle", `${like}%`], ["display_name", `%${like}%`]];
    for (let from = 0; open.length && from < MOST_ROUNDS * ROWS && found.length <= MOST_PEOPLE; from += ROWS) {
      const pages = await Promise.all(open.map(async ([column, pattern]) => (await mustData(soc(admin, "profiles").select(PERSON_COLS)
        .eq("is_active", true).eq("is_adult", true).ilike(column, pattern).order("handle").range(from, from + ROWS - 1),
        "Could not search for people.") ?? []) as PersonRow[]));
      await keep(pages.flat().filter(fits));
      open = open.filter((_, i) => pages[i].length === ROWS);
    }
    more = open.length > 0;
  }
  // The typed handle or name itself, then handles that start with it, then names.
  const rank = (r: PersonRow) => (r.handle === q ? 0 : r.display_name.toLowerCase() === q ? 1 : r.handle.startsWith(q) ? 2 : 3);
  found.sort((a, b) => rank(a) - rank(b) || a.handle.localeCompare(b.handle));
  const most = q ? MOST_PEOPLE : MOST_FOLLOWED;
  return {
    people: found.slice(0, most).map((r) => ({ publicProfileId: r.public_profile_id, handle: r.handle, displayName: r.display_name,
      city: r.city, isFollowing: followed.has(r.public_profile_id) })),
    more: more || found.length > most,
  };
}

export type PersonAction = "follow" | "unfollow" | "block";
/** The same as from a post, for a person whose posts are not at hand. */
export async function actOnPerson(admin: SupabaseClient, viewerId: string, handle: string, action: PersonAction): Promise<{ ok: true; profileId: string }> {
  const id = await findPerson(admin, viewerId, handle).catch(async (gone) => {
    // The answer to the first block can get lost, so the member may block again. That tells them nothing new.
    const own = action === "block" ? (await listBlockedPeople(admin, viewerId)).find((p) => p.handle === handle.trim().toLowerCase()) : undefined;
    if (!own) throw gone;
    return own.publicProfileId;
  });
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
