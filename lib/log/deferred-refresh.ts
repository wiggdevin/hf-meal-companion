/** Re-pin stale catalog picks in a deferred log to each food's current revision, preserving grams. */
import { rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { getFoodDetail, toCachedRevision } from "@/lib/catalog-client";
import type { CachedRevision } from "@/lib/db/catalog-cache";
import { catalogCard } from "@/lib/log/catalog-card";
import type { LogPick } from "@/lib/log/picked-commit";

export type CurrentRevision = (catalogFoodId: number, h: AccountHandle) => Promise<CachedRevision | "gone" | "offline">;
export type Refreshed = { status: "ok"; picks: LogPick[]; changed: boolean } | { status: "gone"; name: string } | { status: "offline" };
type CatalogPick = Extract<LogPick, { source: "catalog" }>;

export const currentRevisionOnline: CurrentRevision = async (catalogFoodId, h) => {
  try {
    const detail = await getFoodDetail(catalogFoodId, { account: h });
    return detail.kind === "ok" ? toCachedRevision(detail.detail) : detail.kind === "not_found" ? "gone" : "offline";
  } catch (e) { rethrowAccountChanged(e); return "offline"; }
};

function repinned(pick: CatalogPick, revision: CachedRevision): CatalogPick {
  const old = pick.revision.portions.find((p) => p.id === pick.portionId);
  const portion = old ? revision.portions.find((p) => p.description === old.description && Math.abs(p.gramWeight - old.gramWeight) < 1e-9) : undefined;
  const qty = portion ? pick.qty : pick.grams;
  const card = catalogCard({
    revision, entryId: pick.card.id, itemId: pick.itemId, foodRefId: pick.foodRefId ?? `local:${pick.card.foodId}`,
    grams: pick.grams, qty, portion: portion ?? null, at: new Date(pick.card.at), flags: pick.card.flags,
  });
  return { ...pick, revision, card, qty, unit: portion ? "portion" : "g", portionId: portion?.id ?? null };
}

export async function refreshCatalogPicks(
  picks: LogPick[], h: AccountHandle, current: CurrentRevision = currentRevisionOnline,
): Promise<Refreshed> {
  const out: LogPick[] = [];
  let changed = false;
  for (const pick of picks) {
    if (pick.source !== "catalog") { out.push(pick); continue; }
    const now = await current(pick.revision.catalog_food_id, h);
    if (now === "offline") return { status: "offline" };
    if (now === "gone") return { status: "gone", name: pick.card.name };
    if (now.revision_id === pick.revision.revision_id) { out.push(pick); continue; }
    changed = true;
    out.push(repinned(pick, now));
  }
  return { status: "ok", picks: out, changed };
}
