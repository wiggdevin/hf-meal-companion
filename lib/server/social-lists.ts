/** A member's own lists: the posts they saved, liked or hid, and the people they blocked. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { mustOk, readVisiblePosts, resolveVisibleProfileIdsStrict, soc, socAll, socByKeys } from "@/lib/server/social-store";
import type { BlockedPerson, SocialPostView } from "@/lib/social/types";

const MARKS = { saved: "save_recipe", liked: "like", hidden: "not_interested" } as const;
export type PostList = keyof typeof MARKS;
export const isPostList = (v: string): v is PostList => Object.hasOwn(MARKS, v);
type Mark = { post_id: string; kind: string; created_at: string };

const cursorOf = (m: Mark): string => Buffer.from(`${m.created_at}|${m.post_id}`).toString("base64url");
function readCursor(raw: string): Pick<Mark, "created_at" | "post_id"> {
  const [created_at, post_id, more] = Buffer.from(raw, "base64url").toString("utf8").split("|");
  if (more !== undefined || !/^[0-9a-f-]{36}$/i.test(post_id ?? "") || !/^\d{4}-\d{2}-\d{2}T/.test(created_at) || !Date.parse(created_at)) {
    throw new HttpError(400, "invalid_cursor", "Invalid list cursor.");
  }
  return { created_at, post_id };
}
type Place = Pick<Mark, "created_at" | "post_id">;
const newestFirst = (a: Place, b: Place): number =>
  Date.parse(b.created_at) - Date.parse(a.created_at) || (a.post_id < b.post_id ? 1 : a.post_id > b.post_id ? -1 : 0);

/** The newest mark first. A post that was taken down, reported by the viewer or written by a blocked person is left out,
 *  and a hidden post is in the hidden list only. */
export async function listMarkedPosts(
  admin: SupabaseClient, viewerId: string, list: PostList, { cursor, limit = 20 }: { cursor?: string; limit?: number },
): Promise<{ items: SocialPostView[]; nextCursor: string | null }> {
  const after = cursor ? readCursor(cursor) : null;
  const rows = await socAll<Mark>(admin, "post_reactions", (q) => q.select("post_id,kind,created_at")
    .eq("viewer_profile_id", viewerId).in("kind", [MARKS[list], "report", "not_interested"]).order("post_id").order("kind"), "Could not load your list.");
  const away = new Set(rows.filter((r) => r.kind !== MARKS[list]).map((r) => r.post_id));
  const marks = rows.filter((r) => r.kind === MARKS[list] && !away.has(r.post_id) && (!after || newestFirst(after, r) < 0)).sort(newestFirst);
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
