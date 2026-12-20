"use client";
import { useEffect, useMemo, useState } from "react";
import { AccountChanged, currentAccountOrNull } from "@/lib/device/account";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import { groupAlerts, loadRecallAlerts } from "@/lib/shopping/recall-client";
import type { IngredientIdentity } from "@/lib/shopping/types";

type Row = { id: string; identity: IngredientIdentity | null };
type Read = { epoch: number; periodId: string | null; key: string; alerts: readonly RecallReportAlert[] };
const NONE: readonly RecallReportAlert[] = [];

export function rowsKey(lines: readonly Row[], pantry: readonly Row[], rebuild = ""): string {
  const one = (k: string, r: Row) => `${k}:${r.id}:${r.identity?.foodRefId ?? ""}:`
    + `${r.identity?.catalogFoodRevisionId ?? ""}:${r.identity?.foodDbId ?? ""}`;
  const rows = [...lines.map((r) => one("l", r)), ...pantry.map((r) => one("p", r))].sort().join("|");
  return rows ? `${rebuild}#${rows}` : "";
}

/** Loads FDA recall reports matched to the active account's current list and pantry rows. */
export function useRecallAlerts(periodId: string | null, lines: readonly Row[], pantry: readonly Row[], rebuild = "") {
  const key = useMemo(() => rowsKey(lines, pantry, rebuild), [lines, pantry, rebuild]);
  const epoch = currentAccountOrNull()?.epoch ?? null;
  const [read, setRead] = useState<Read | null>(null);
  useEffect(() => {
    const handle = currentAccountOrNull();
    if (!handle || !key) return;
    let live = true;
    void loadRecallAlerts(handle, periodId).then(
      (alerts) => { if (live) setRead({ epoch: handle.epoch, periodId, key, alerts: alerts ?? [] }); },
      (cause) => { if (live && !(cause instanceof AccountChanged)) setRead(null); },
    );
    return () => { live = false; };
  }, [epoch, periodId, key]);
  const mine = read && read.epoch === epoch && read.periodId === periodId && read.key === key ? read.alerts : NONE;
  return useMemo(() => ({ lines: groupAlerts(mine, "line", lines), pantry: groupAlerts(mine, "pantry", pantry) }), [mine, lines, pantry]);
}
