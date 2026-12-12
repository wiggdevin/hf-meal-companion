/**
 * The phone's read of recall reports (Phase 20 2a, S9, spec D9). The call goes out under the
 * account handle it is given, so an answer for an account that has since changed is never shown
 * (`accountFetch` throws `AccountChanged`). Any failure answers null: the list shows nothing.
 */
import { AccountChanged, accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { identityKey, type RecallReportAlert } from "@/lib/shopping/recall-alerts";
import type { IngredientIdentity } from "@/lib/shopping/types";

const textOrNull = (value: unknown): value is string | null => value === null || typeof value === "string";

/** One alert from the wire, or null when any field is malformed or the link is not an FDA link. */
export function asRecallAlert(value: unknown): RecallReportAlert | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (row.kind !== "line" && row.kind !== "pantry") return null;
  if (typeof row.id !== "string" || typeof row.identityKey !== "string" || typeof row.recallNumber !== "string" || typeof row.link !== "string") return null;
  if (!row.link.startsWith("https://api.fda.gov/")) return null;
  if (!textOrNull(row.reason) || !textOrNull(row.classification) || !textOrNull(row.status)
    || !textOrNull(row.codeInfo) || !textOrNull(row.reportDate)) return null;
  return { kind: row.kind, id: row.id, identityKey: row.identityKey, recallNumber: row.recallNumber, reason: row.reason,
    classification: row.classification, status: row.status, codeInfo: row.codeInfo,
    reportDate: row.reportDate, link: row.link };
}

/**
 * The alerts for this period's lines and the account's pantry (the pantry alone with no period), or
 * null when they could not be read.
 */
export async function loadRecallAlerts(h: AccountHandle, periodId: string | null): Promise<RecallReportAlert[] | null> {
  try {
    const res = await accountFetch(h, `/api/shopping/recalls${periodId ? `?periodId=${encodeURIComponent(periodId)}` : ""}`,
      { cache: "no-store" }, { budget: "prefs" });
    if (!res.ok) return null;
    const body = await accountJson<{ periodId?: unknown; alerts?: unknown }>(h, res);
    // An answer for another list is not this list's.
    if ((body?.periodId ?? null) !== periodId || !Array.isArray(body.alerts)) return null;
    return body.alerts.flatMap((row) => { const alert = asRecallAlert(row); return alert ? [alert] : []; });
  } catch (cause) {
    if (cause instanceof AccountChanged) throw cause;
    return null;
  }
}

/**
 * Alerts by row, for the row components, for the rows on screen only: an alert is kept when the
 * rendered row still has the identity the server matched it for (`identityKey`).
 */
export function groupAlerts(alerts: readonly RecallReportAlert[], kind: "line" | "pantry",
  rows: readonly { id: string; identity: IngredientIdentity | null }[]):
  ReadonlyMap<string, readonly RecallReportAlert[]> {
  const shown = new Map(rows.map((row) => [row.id, identityKey(row.identity)]));
  const map = new Map<string, RecallReportAlert[]>();
  for (const alert of alerts) {
    if (alert.kind !== kind || shown.get(alert.id) !== alert.identityKey) continue;
    map.set(alert.id, [...(map.get(alert.id) ?? []), alert]);
  }
  return map;
}
