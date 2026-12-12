"use client";

import { useEffect, useMemo, useState } from "react";
import { AccountChanged, currentAccountOrNull } from "@/lib/device/account";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import { groupAlerts, loadRecallAlerts } from "@/lib/shopping/recall-client";
import type { IngredientIdentity } from "@/lib/shopping/types";

type Row = { id: string; identity: IngredientIdentity | null };
const NONE: readonly RecallReportAlert[] = [];
type Read = { epoch: number; periodId: string | null; key: string; alerts: readonly RecallReportAlert[] };

/** Which rows, and which identity each carries: a rebuild or an identity edit changes it. */
export function rowsKey(lines: readonly Row[], pantry: readonly Row[], rebuild = ""): string {
  const one = (kind: string, row: Row) => `${kind}:${row.id}:${row.identity?.foodRefId ?? ""}:`
    + `${row.identity?.catalogFoodRevisionId ?? ""}:${row.identity?.foodDbId ?? ""}`;
  const rows = [...lines.map((row) => one("l", row)), ...pantry.map((row) => one("p", row))].sort().join("|");
  return rows ? `${rebuild}#${rows}` : "";
}

/**
 * Recall reports for the open list and the pantry (Phase 20 2a, S9). Read on mount, and again when
 * the rows, their identities or the list's plan revision change (a rebuild can reuse ids and
 * identities). An answer belongs to the account, list, plan revision and row set it was asked for:
 * one that arrives after any of them changed is dropped, and a failed read shows nothing. With no
 * list the pantry alone is read. A report shows only on a row whose identity is the one the server
 * matched it for (`groupAlerts`).
 */
export function useRecallAlerts(periodId: string | null, lines: readonly Row[], pantry: readonly Row[],
  rebuild = "") {
  const key = useMemo(() => rowsKey(lines, pantry, rebuild), [lines, pantry, rebuild]);
  const owner = currentAccountOrNull();
  const epoch = owner?.epoch ?? null;
  const [read, setRead] = useState<Read | null>(null);
  useEffect(() => {
    const handle = currentAccountOrNull();
    if (!handle || !key) return;
    let live = true;
    void loadRecallAlerts(handle, periodId).then((alerts) => {
      if (live) setRead({ epoch: handle.epoch, periodId, key, alerts: alerts ?? [] });
    }, (cause) => {
      if (live && !(cause instanceof AccountChanged)) setRead(null);
    });
    return () => { live = false; };
  }, [epoch, periodId, key]);
  const mine = read && read.epoch === epoch && read.periodId === periodId && read.key === key ? read.alerts : NONE;
  return useMemo(() => ({ lines: groupAlerts(mine, "line", lines), pantry: groupAlerts(mine, "pantry", pantry) }),
    [mine, lines, pantry]);
}
