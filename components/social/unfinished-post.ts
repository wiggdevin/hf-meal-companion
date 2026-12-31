import { currentAccountOrNull, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import type { PostKind, Tribe } from "@/lib/social/types";
import { isSharedWorkout, type SharedWorkout } from "@/lib/social/workout";

const KEY = "community-post", MOST_KEPT = 5;
export const POST_KINDS: readonly PostKind[] = ["photo", "video", "recipe", "routine", "tip"];
/** The text of a post that was not published yet. It stays on this phone, under the account that wrote it. */
export type UnfinishedPost = {
  id: string; kind: PostKind; tribe: Tribe; vals: Record<string, string>; ings: { name: string; grams: string }[];
  /** A photo or video was chosen. The file itself is not kept. */
  media: boolean;
  workout?: SharedWorkout;
  /** The last try to publish it: what was sent, and the id that the server knows it by. */
  sent?: { what: string; requestId: string };
};
/** The posts that are on their way to the server. None is offered as unfinished while its answer is still to come. */
const sending = new Set<string>();

const isText = (v: unknown): v is string => typeof v === "string";
const isPost = (p: UnfinishedPost | null): boolean => isText(p?.id) && POST_KINDS.includes(p.kind) && (p.tribe === "sweet" || p.tribe === "salty")
  && Object.values(p.vals).every(isText) && p.ings.every((r) => isText(r.name) && isText(r.grams))
  && (p.workout === undefined || isSharedWorkout(p.workout)) && (p.sent === undefined || (isText(p.sent.what) && isText(p.sent.requestId)));
/** The one that was typed last comes first. */
function readAll(h: AccountHandle): UnfinishedPost[] {
  const readable = (p: UnfinishedPost | null) => { try { return isPost(p); } catch { return false; } };
  try {
    const all = JSON.parse(readAccountItem(h, KEY) ?? "[]") as UnfinishedPost[];
    return Array.isArray(all) ? all.filter(readable) : [];
  } catch { return []; }
}
function writeAll(h: AccountHandle, posts: readonly UnfinishedPost[]): void {
  if (!posts.length) removeAccountItem(h, KEY);
  // Another account can be signed in by the time an answer arrives. The text then stays, with the id that keeps it from being posted twice.
  else if (isCurrent(h)) writeAccountItem(h, KEY, JSON.stringify(posts.slice(0, MOST_KEPT)));
}
export const readUnfinished = (h: AccountHandle | null = currentAccountOrNull()): UnfinishedPost | null =>
  (h && readAll(h).find((p) => !sending.has(p.id))) ?? null;
/** Null forgets it. */
export function keepUnfinished(h: AccountHandle | null, id: string, post: Omit<UnfinishedPost, "id" | "sent"> | null): void {
  if (!h || !isCurrent(h)) return;
  const all = readAll(h), sent = all.find((p) => p.id === id)?.sent, others = all.filter((p) => p.id !== id);
  writeAll(h, post ? [{ ...post, id, ...(sent && { sent }) }, ...others] : others);
}
/** Marks a post as on its way. The app can be closed before the answer is there, so the id of the request is kept with the text:
 *  the same post sent again gets the post that the server already has. Call `answered` when the server is done. */
export function sendUnfinished(h: AccountHandle | null, id: string, what: string): { requestId: string; answered: (published: boolean) => void } {
  const all = h ? readAll(h) : [], sent = all.find((p) => p.id === id)?.sent;
  const requestId = sent?.what === what ? sent.requestId : crypto.randomUUID();
  if (h) writeAll(h, all.map((p) => (p.id === id ? { ...p, sent: { what, requestId } } : p)));
  sending.add(id);
  return { requestId, answered: (published) => {
    sending.delete(id);
    if (published && h) writeAll(h, readAll(h).filter((p) => p.id !== id));
  } };
}
/** The server took that post down, so the next try is another one. */
export function forgetSent(h: AccountHandle | null, id: string): void {
  if (h) writeAll(h, readAll(h).map(({ sent, ...p }) => (sent && p.id !== id ? { ...p, sent } : p)));
}
