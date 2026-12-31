import { AccountChanged, accountFetch, accountJson, accountKey, type AccountHandle } from "@/lib/device/account";
import { identityKey, type OwnFoodReport, type RecallReportAlert } from "@/lib/shopping/recall-alerts";
import { text, textOrNull } from "@/lib/shopping/shared";
import type { IngredientIdentity } from "@/lib/shopping/types";

export function asRecallAlert(value: unknown): RecallReportAlert | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  if ((r.kind !== "line" && r.kind !== "pantry" && r.kind !== "food") || !text(r.id) || !text(r.identityKey)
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
/** The reports on food that this account ate or saved. None when they cannot be read: then the page says nothing. */
export async function loadOwnFoodReports(h: AccountHandle): Promise<OwnFoodReport[]> {
  try {
    const res = await accountFetch(h, "/api/shopping/recalls?of=foods", { cache: "no-store" }, { budget: "prefs" });
    const body = res.ok ? await accountJson<{ foods?: unknown }>(h, res) : null;
    return (Array.isArray(body?.foods) ? body.foods as Record<string, unknown>[] : []).flatMap((food) => {
      const alerts = Array.isArray(food?.alerts) ? food.alerts.flatMap((a) => asRecallAlert(a) ?? []) : [];
      return alerts.length && text(food.id) && text(food.name) && textOrNull(food.ateOn) ? [{ id: food.id, name: food.name, ateOn: food.ateOn, alerts }] : [];
    });
  } catch (cause) { if (cause instanceof AccountChanged) throw cause; return []; }
}
const SEEN = "recall-reports-seen", SEEN_MAX = 200;
const seenKey = (food: OwnFoodReport, a: RecallReportAlert) => `${food.id} ${a.recallNumber}`;
function seenReports(h: AccountHandle): string[] {
  try { const kept: unknown = JSON.parse(localStorage.getItem(accountKey(h, SEEN)) ?? "[]"); return Array.isArray(kept) ? kept.filter(text) : []; } catch { return []; }
}
/** Without the ones that the person has read. A new report on the same food shows again. */
export function unseenReports(h: AccountHandle, foods: readonly OwnFoodReport[]): OwnFoodReport[] {
  const seen = new Set(seenReports(h));
  return foods.filter((food) => food.alerts.some((a) => !seen.has(seenKey(food, a))));
}
export function keepSeen(h: AccountHandle, foods: readonly OwnFoodReport[]): void {
  const now = foods.flatMap((food) => food.alerts.map((a) => seenKey(food, a)));
  try { localStorage.setItem(accountKey(h, SEEN), JSON.stringify([...new Set([...now, ...seenReports(h)])].slice(0, SEEN_MAX))); } catch { /* Optional: it shows once more next time. */ }
}
export function groupAlerts(alerts: readonly RecallReportAlert[], kind: "line" | "pantry",
  rows: readonly { id: string; identity: IngredientIdentity | null }[]): ReadonlyMap<string, readonly RecallReportAlert[]> {
  const shown = new Map(rows.map((r) => [r.id, identityKey(r.identity)]));
  const map = new Map<string, RecallReportAlert[]>();
  for (const a of alerts) if (a.kind === kind && shown.get(a.id) === a.identityKey) map.set(a.id, [...(map.get(a.id) ?? []), a]);
  return map;
}
