import { AccountChanged, accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { identityKey, type RecallReportAlert } from "@/lib/shopping/recall-alerts";
import { text, textOrNull } from "@/lib/shopping/shared";
import type { IngredientIdentity } from "@/lib/shopping/types";

export function asRecallAlert(value: unknown): RecallReportAlert | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  if ((r.kind !== "line" && r.kind !== "pantry") || !text(r.id) || !text(r.identityKey)
    || !text(r.recallNumber) || !text(r.link) || !r.link.startsWith("https://api.fda.gov/")) return null;
  if (!textOrNull(r.reason) || !textOrNull(r.classification) || !textOrNull(r.status)
    || !textOrNull(r.codeInfo) || !textOrNull(r.reportDate)) return null;
  return {
    kind: r.kind, id: r.id, identityKey: r.identityKey, recallNumber: r.recallNumber, reason: r.reason,
    classification: r.classification, status: r.status, codeInfo: r.codeInfo, reportDate: r.reportDate, link: r.link,
  };
}
export async function loadRecallAlerts(h: AccountHandle, periodId: string | null): Promise<RecallReportAlert[] | null> {
  try {
    const res = await accountFetch(h, `/api/shopping/recalls${periodId ? `?periodId=${encodeURIComponent(periodId)}` : ""}`,
      { cache: "no-store" }, { budget: "prefs" });
    if (!res.ok) return null;
    const body = await accountJson<{ periodId?: unknown; alerts?: unknown }>(h, res);
    if ((body?.periodId ?? null) !== periodId || !Array.isArray(body.alerts)) return null;
    return body.alerts.flatMap((row) => { const a = asRecallAlert(row); return a ? [a] : []; });
  } catch (cause) { if (cause instanceof AccountChanged) throw cause; return null; }
}
export function groupAlerts(alerts: readonly RecallReportAlert[], kind: "line" | "pantry",
  rows: readonly { id: string; identity: IngredientIdentity | null }[]): ReadonlyMap<string, readonly RecallReportAlert[]> {
  const shown = new Map(rows.map((r) => [r.id, identityKey(r.identity)]));
  const map = new Map<string, RecallReportAlert[]>();
  for (const a of alerts) if (a.kind === kind && shown.get(a.id) === a.identityKey) map.set(a.id, [...(map.get(a.id) ?? []), a]);
  return map;
}
