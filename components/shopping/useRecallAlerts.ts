"use client";

import { useEffect, useMemo, useState } from "react";
import { AccountChanged, currentAccountOrNull } from "@/lib/device/account";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import { groupAlerts, loadRecallAlerts } from "@/lib/shopping/recall-client";
import type { IngredientIdentity } from "@/lib/shopping/types";

type Row = { id: string; identity: IngredientIdentity | null };
const NONE: readonly RecallReportAlert[] = [];
type Read = { epoch: number; periodId: string; key: string; alerts: readonly RecallReportAlert[] };

/** Which rows, and which identity each carries: a rebuild or an identity edit changes it. */
export function rowsKey(lines: readonly Row[], pantry: readonly Row[]): string {
  const one = (kind: string, row: Row) => `${kind}:${row.id}:${row.identity?.foodRefId ?? ""}:`
    + `${row.identity?.catalogFoodRevisionId ?? ""}:${row.identity?.foodDbId ?? ""}`;
  return [...lines.map((row) => one("l", row)), ...pantry.map((row) => one("p", row))].sort().join("|");
}

/**
 * Recall reports for the open list and the pantry (Phase 20 2a, S9). Read on mount, and again when
 * the rows or their identities change. An answer belongs to the account, list and row set it was
 * asked for: one that arrives after any of them changed is dropped, and a failed read shows nothing.
 */
export function useRecallAlerts(periodId: string | null, lines: readonly Row[], pantry: readonly Row[]) {
  const key = useMemo(() => rowsKey(lines, pantry), [lines, pantry]);
  const owner = currentAccountOrNull();
  const epoch = owner?.epoch ?? null;
  const [read, setRead] = useState<Read | null>(null);
  useEffect(() => {
    const handle = currentAccountOrNull();
    if (!handle || !periodId || !key) return;
    let live = true;
    void loadRecallAlerts(handle, periodId).then((alerts) => {
      if (live) setRead({ epoch: handle.epoch, periodId, key, alerts: alerts ?? [] });
    }, (cause) => {
      if (live && !(cause instanceof AccountChanged)) setRead(null);
    });
    return () => { live = false; };
  }, [epoch, periodId, key]);
  const mine = read && read.epoch === epoch && read.periodId === periodId && read.key === key ? read.alerts : NONE;
  return useMemo(() => ({ lines: groupAlerts(mine, "line"), pantry: groupAlerts(mine, "pantry") }), [mine]);
}
