import { currentAccountOrNull, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import type { PostKind, Tribe } from "@/lib/social/types";

const KEY = "community-post";
export const POST_KINDS: readonly PostKind[] = ["photo", "video", "recipe", "routine", "tip"];
/** The text of a post that was not published yet. It stays on this phone, under the account that wrote it. */
export type UnfinishedPost = {
  kind: PostKind; tribe: Tribe; vals: Record<string, string>; ings: { name: string; grams: string }[];
  /** A photo or video was chosen. The file itself is not kept. */
  media: boolean;
};
/** The post that is on its way to the server. It is not offered as unfinished while its answer is still to come. */
let sending: string | null = null;

const isText = (v: unknown): v is string => typeof v === "string";
export function readUnfinished(h: AccountHandle | null = currentAccountOrNull()): UnfinishedPost | null {
  const raw = h && readAccountItem(h, KEY);
  if (!raw || raw === sending) return null;
  try {
    const p = JSON.parse(raw) as UnfinishedPost;
    return POST_KINDS.includes(p.kind) && (p.tribe === "sweet" || p.tribe === "salty") && Object.values(p.vals).every(isText)
      && p.ings.every((r) => isText(r.name) && isText(r.grams)) ? p : null;
  } catch { return null; }
}
/** Null forgets it. */
export function keepUnfinished(h: AccountHandle | null, post: UnfinishedPost | null): void {
  if (!h || !isCurrent(h)) return;
  if (post) writeAccountItem(h, KEY, JSON.stringify(post)); else removeAccountItem(h, KEY);
}
/** Marks the kept text as on its way. Call the answer when the server is done. A text typed since then is another post, and stays. */
export function sendUnfinished(h: AccountHandle | null): (published: boolean) => void {
  const raw = h && readAccountItem(h, KEY);
  sending = raw;
  return (published) => {
    if (sending === raw) sending = null;
    if (published && h && readAccountItem(h, KEY) === raw) removeAccountItem(h, KEY);
  };
}
