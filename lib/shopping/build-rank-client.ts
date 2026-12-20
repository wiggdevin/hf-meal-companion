"use client";
import { accountFetch, accountHandle, accountJson, type AccountHandle } from "@/lib/device/account";
import { jsonInit } from "@/lib/shopping/client-http";
import type { Provenance } from "@/lib/types";

export const RANK_PURPOSE = "shopping-build-rank";
const APP: Provenance = { ai: false, source: "app" };
export type RankedDeck<T extends { id: string }> = { items: T[]; provenance: Provenance };

export function applyRankOrder<T extends { id: string }>(items: readonly T[], order: readonly string[]): T[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out: T[] = [];
  const seen = new Set<string>();
  for (const id of order) { const item = byId.get(id); if (item && !seen.has(id)) { seen.add(id); out.push(item); } }
  for (const item of items) if (!seen.has(item.id)) out.push(item);
  return out;
}
const validProvenance = (v: unknown): Provenance | null => {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  if (r.ai === true && r.source === "jev" && r.purpose === RANK_PURPOSE) return { ai: true, source: "jev", purpose: RANK_PURPOSE };
  return r.ai === false && r.source === "app" ? APP : null;
};
export async function rankCandidates<T extends { id: string; name: string }>(
  items: readonly T[], opts: { account?: AccountHandle; fetchImpl?: typeof fetch } = {},
): Promise<RankedDeck<T>> {
  const plain = { items: [...items], provenance: APP };
  if (!items.length || items.length > 30) return plain;
  try {
    const account = opts.account ?? accountHandle();
    const res = await accountFetch(account, "/api/shopping/build/rank",
      jsonInit("POST", { candidates: items.map(({ id, name }) => ({ id, name })) }),
      { budget: "rank", fetchImpl: opts.fetchImpl });
    if (!res.ok) return plain;
    const body = await accountJson<{ order?: unknown; provenance?: unknown } | null>(account, res);
    const stamp = validProvenance(body?.provenance);
    if (!stamp?.ai || !Array.isArray(body?.order) || !body.order.every((id) => typeof id === "string")) return plain;
    return { items: applyRankOrder(items, body.order as string[]), provenance: stamp };
  } catch { return plain; }
}
