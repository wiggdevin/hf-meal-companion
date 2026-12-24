"use client";
/**
 * JG-024: a weigh-in card keeps the id of the targets from before it. When the weigh-in that made those targets is taken back,
 * this list leads on to the targets from before that one, as removing a link from a chain does.
 */
import type { AccountHandle } from "@/lib/device/account";
import { getMeta, putMeta } from "@/lib/sync/idb";

const KEY = "undone_weights", KEPT = 50;
/** `lb` is the weight that made the targets. A restored copy has none: it always leads on to its original. */
type Link = { before: string; lb?: number };
const read = (h: AccountHandle) => getMeta<Record<string, Link>>(h, KEY).then((v) => v ?? {}, (): Record<string, Link> => ({}));

export async function leadOn(h: AccountHandle, links: Record<string, Link>): Promise<void> {
  const kept = { ...await read(h), ...links };
  await putMeta(h, KEY, Object.fromEntries(Object.entries(kept).slice(-KEPT))).catch(() => undefined);
}
/** The targets to restore instead of `id`. `isNewest` tells that the newest weigh-in left on the phone has this weight. */
export async function targetsBefore(h: AccountHandle, id: string, isNewest: (lb: number) => boolean): Promise<string> {
  const links = await read(h), seen = new Set<string>();
  let at = id;
  for (let link = links[at]; link && !seen.has(at) && !(link.lb !== undefined && isNewest(link.lb)); link = links[at]) { seen.add(at); at = link.before; }
  return at;
}
