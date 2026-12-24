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

/** `guess`: these targets rest on the weight that was taken back, but maybe another weigh-in with the same weight made them. A link that is there stays. */
export async function leadOn(h: AccountHandle, links: Record<string, Link>, guess?: string, to?: Link): Promise<void> {
  const had = await read(h), seen = new Set<string>();
  let at = guess;
  while (at && had[at] && had[at].lb === undefined && !seen.has(at)) { seen.add(at); at = had[at].before; }
  const kept = { ...had, ...(at && to && !had[at] && at !== to.before ? { [at]: to } : {}), ...links };
  await putMeta(h, KEY, Object.fromEntries(Object.entries(kept).slice(-KEPT))).catch(() => undefined);
}
/** The targets to restore instead of `id`. `isNewest` tells that the newest weigh-in left on the phone has this weight. */
export async function targetsBefore(h: AccountHandle, id: string, isNewest: (lb: number) => boolean): Promise<string> {
  const links = await read(h), seen = new Set<string>();
  let at = id;
  for (let link = links[at]; link && !seen.has(at) && !(link.lb !== undefined && isNewest(link.lb)); link = links[at]) { seen.add(at); at = link.before; }
  return at;
}
