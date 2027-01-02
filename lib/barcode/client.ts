/** Browser barcode API client and shared wire types. */
import type { CachedRevision } from "@/lib/db/catalog-cache";
import { isDeadline } from "@/lib/fetch-with-deadline";
import { accountFetch, accountHandle, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { foodMembershipEpoch, foodRulesEpoch, recipeVerdictEpoch } from "@/lib/foods/rules-epoch";
import { mark, type TimingRun } from "@/lib/timing";
import type { PolicyVerdict } from "@/lib/policy/constraints";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import type { Provenance } from "@/lib/types";

export { resolveOffline } from "@/lib/barcode/scan-cache";
export type BarcodeRequest = { gtin: string; hint?: { brand?: string; name?: string } };
export type BarcodeMatch = {
  foodRefId: string; catalogFoodId: number; revisionId: number; description: string; brand: string | null;
  source: "fdc_foundation" | "fdc_sr_legacy" | "fdc_fndds" | "fdc_branded" | "off";
  qualityClass: "analytical" | "survey" | "label" | "crowd"; qualityFlags: string[];
  per100g: Record<string, number | null>; portions: { id: number; description: string; gramWeight: number; isDefault: boolean }[];
  ingredientsText: string | null; allergenTags: string[]; attribution: string | null; policy: PolicyVerdict;
  /** Set on an offline answer that cannot be shown as it was saved. */
  offlineNote?: "rules_changed" | "list_not_saved";
};
export type BarcodeResponse = (
  | { status: "resolved"; gtin14: string; cached: boolean; match: BarcodeMatch }
  | { status: "ambiguous"; gtin14: string; cached: boolean; matches: BarcodeMatch[] }
  | { status: "not_found"; gtin14: string; searchHint: { brand?: string; name?: string } }
) & {
  provenance?: Provenance;
  /** FDA reports that name this barcode. Never kept on the phone: an old copy would miss a new one. */
  recalls?: RecallReportAlert[];
};
export type BarcodeError = { error: "invalid_gtin" | "unauthorized" | "rate_limited" | "upstream_unavailable"; retryAfterMs?: number };
export type ScanRequest = { id: number; data: ImageData };
export type ScanReply = { id: number; results: { text: string; format: string }[]; error?: true };
/** `verdictEpoch` moves when any answer of the server names newer rules, also a change made on another phone. */
export type ScanRulesStamp = { rulesEpoch: number; membershipEpoch: number; verdictEpoch: number };
export { SCAN_FORMATS } from "@/lib/barcode/formats";

export class ScanUnavailable extends Error {
  constructor(public gtin14: string, public retryAfterMs?: number) { super("The scan service is unreachable."); this.name = "ScanUnavailable"; }
}
export class BarcodeRejected extends Error {
  constructor(public code: BarcodeError["error"]) { super("That is not a barcode we can read."); this.name = "BarcodeRejected"; }
}
export const scanRulesStamp = (): ScanRulesStamp => ({ rulesEpoch: foodRulesEpoch(), membershipEpoch: foodMembershipEpoch(), verdictEpoch: recipeVerdictEpoch() });

export async function scanGtin(req: BarcodeRequest, opts: { fetchImpl?: typeof fetch; run?: TimingRun; account?: AccountHandle } = {}): Promise<BarcodeResponse> {
  const h = opts.account ?? accountHandle();
  mark("barcode", "lookup", opts.run);
  let res: Response;
  try {
    res = await accountFetch(h, "/api/foods/barcode", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(req) }, { budget: "barcode", fetchImpl: opts.fetchImpl });
  } catch (e) { rethrowAccountChanged(e); throw new ScanUnavailable(req.gtin); }
  if (res.ok) {
    try { return await accountJson<BarcodeResponse>(h, res); } catch (e) { rethrowAccountChanged(e); throw new ScanUnavailable(req.gtin); }
  }
  if (res.status === 400) {
    let body: Partial<BarcodeError> = {};
    try { body = await accountJson<Partial<BarcodeError>>(h, res); } catch (e) { rethrowAccountChanged(e); if (isDeadline(e)) throw new ScanUnavailable(req.gtin); }
    throw new BarcodeRejected(body.error ?? "invalid_gtin");
  }
  const retryAfter = Number(res.headers.get("retry-after"));
  throw new ScanUnavailable(req.gtin, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined);
}

export const toCachedRevision = (m: BarcodeMatch, gtin14: string, now: number = Date.now(), stamp: ScanRulesStamp = scanRulesStamp()): CachedRevision => ({
  revision_id: m.revisionId, catalog_food_id: m.catalogFoodId, description: m.description, brand: m.brand, source: m.source,
  version_label: m.attribution ?? m.source, per_100g: m.per100g, portions: m.portions, gtin14, food_ref_id: m.foodRefId,
  allergen_tags: m.allergenTags, ingredients_text: m.ingredientsText, policy: m.policy, rules_epoch: stamp.rulesEpoch, membership_epoch: stamp.membershipEpoch, verdict_epoch: stamp.verdictEpoch, cached_at: new Date(now).toISOString(),
});

/** Whether the phone has heard of no newer rules since `stamp`. */
export const rulesStand = (stamp: Partial<ScanRulesStamp>): boolean => {
  const cur = scanRulesStamp();
  return stamp.rulesEpoch === cur.rulesEpoch && stamp.membershipEpoch === cur.membershipEpoch && stamp.verdictEpoch === cur.verdictEpoch;
};
/** What a saved scan still says: a block stays, and any other verdict only while its rules stand. */
export const savedPolicy = (c: CachedRevision): PolicyVerdict => c.policy && (c.policy.verdict === "blocked"
  || rulesStand({ rulesEpoch: c.rules_epoch, membershipEpoch: c.membership_epoch, verdictEpoch: c.verdict_epoch })) ? c.policy : { verdict: "unverified" };

export function offlineMatch(cached: CachedRevision): BarcodeMatch | null {
  if (!cached.food_ref_id) return null;
  const policy = savedPolicy(cached);
  const offlineNote = cached.policy?.verdict === "allowed" && policy.verdict !== "allowed" ? "rules_changed" as const
    : cached.ingredients_text === undefined ? "list_not_saved" as const : undefined;
  return {
    foodRefId: cached.food_ref_id, catalogFoodId: cached.catalog_food_id, revisionId: cached.revision_id,
    description: cached.description, brand: cached.brand, source: cached.source as BarcodeMatch["source"],
    qualityClass: "crowd", qualityFlags: [], per100g: cached.per_100g, portions: cached.portions,
    ingredientsText: cached.ingredients_text ?? null, allergenTags: cached.allergen_tags ?? [], attribution: cached.version_label, policy,
    ...(offlineNote ? { offlineNote } : {}),
  };
}
