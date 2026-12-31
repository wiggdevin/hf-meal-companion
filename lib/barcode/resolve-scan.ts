/** Account-bound barcode resolution with offline cache fallback and retry queue. */
import { AccountChanged, isCurrent, type AccountHandle } from "@/lib/device/account";
import { BarcodeRejected, ScanUnavailable, offlineMatch, rulesStand, scanGtin, scanRulesStamp, toCachedRevision,
  type BarcodeMatch, type BarcodeResponse, type ScanRulesStamp } from "@/lib/barcode/client";
import { addPendingScan, rememberScan, resolveOffline } from "@/lib/barcode/scan-cache";
import { savedCode } from "@/lib/db/catalog-cache";
import type { TimingRun } from "@/lib/timing";

export type ScanOutcome =
  | { kind: "resolved"; response: BarcodeResponse }
  | { kind: "unreadable" | "offline" | "gone" };

/** An answer that was on its way while the phone heard of newer rules allows no food. */
function underNewestRules(answer: BarcodeResponse, stamp: ScanRulesStamp): BarcodeResponse {
  const judged = (m: BarcodeMatch): BarcodeMatch => m.policy.verdict === "allowed" ? { ...m, policy: { verdict: "unverified" } } : m;
  if (answer.status === "not_found" || rulesStand(stamp)) return answer;
  return answer.status === "resolved" ? { ...answer, match: judged(answer.match) } : { ...answer, matches: answer.matches.map(judged) };
}

export async function resolveScan(
  h: AccountHandle, gtin: string, hint: { brand?: string; name?: string } | undefined,
  run: TimingRun | undefined, opts: { fetchImpl?: typeof fetch } = {},
): Promise<ScanOutcome> {
  const stamp = scanRulesStamp();
  try {
    const response = await scanGtin({ gtin, hint }, { run, account: h, fetchImpl: opts.fetchImpl });
    if (response.status === "resolved") {
      try {
        await rememberScan(response.gtin14, toCachedRevision(response.match, response.gtin14, Date.now(), stamp), h);
      } catch (e) {
        if (e instanceof AccountChanged) return { kind: "gone" };
      }
    }
    return isCurrent(h) ? { kind: "resolved", response: underNewestRules(response, stamp) } : { kind: "gone" };
  } catch (e) {
    if (e instanceof AccountChanged || !isCurrent(h)) return { kind: "gone" };
    if (e instanceof BarcodeRejected) return { kind: "unreadable" };
    if (!(e instanceof ScanUnavailable)) throw e;
    return offline(h, savedCode(e.gtin14));
  }
}

async function offline(h: AccountHandle, gtin14: string): Promise<ScanOutcome> {
  try {
    const cached = await resolveOffline(gtin14, h);
    const match = cached ? offlineMatch(cached) : null;
    if (match) return { kind: "resolved", response: { status: "resolved", gtin14, cached: true, match } };
    if (!isCurrent(h)) return { kind: "gone" };
    addPendingScan(gtin14);
    return { kind: "offline" };
  } catch (e) {
    if (e instanceof AccountChanged || !isCurrent(h)) return { kind: "gone" };
    addPendingScan(gtin14);
    return { kind: "offline" };
  }
}
