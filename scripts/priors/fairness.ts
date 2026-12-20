/** Offline fairness audit (H5): race/ethnicity is read only here, never in shipped artifacts. */
import type { PerRespondent } from "@/scripts/priors/metrics";
import type { Panel } from "@/scripts/priors/panel";
export const AUDIT_GROUPS: readonly { code: number; label: string }[] = [
  { code: 1, label: "Mexican American" }, { code: 2, label: "Other Hispanic" }, { code: 3, label: "Non-Hispanic White" },
  { code: 4, label: "Non-Hispanic Black" }, { code: 6, label: "Non-Hispanic Asian" }, { code: 7, label: "Other or multiple" },
];
export const GROUP_DROP_MAX = 0.01, GAP_GROWTH_MAX = 0.02;
export type GroupRow = { label: string; respondents: number; national: number; node: number; change: number };
export type FairnessResult = { rows: GroupRow[]; gapNational: number; gapNode: number; pass: boolean; reasons: string[] };
export function fairnessAudit(panel: Panel, national: PerRespondent, node: PerRespondent): FairnessResult {
  const rows = AUDIT_GROUPS.map(({ code, label }) => {
    let w = 0, a = 0, b = 0, respondents = 0;
    for (let i = 0; i < panel.n; i += 1) {
      if (panel.auditGroup[i] !== code || !national.ranked[i]) continue;
      respondents += 1;
      w += panel.weight[i];
      a += panel.weight[i] * national.ndcg5[i];
      b += panel.weight[i] * node.ndcg5[i];
    }
    return { label, respondents, national: a / w, node: b / w, change: (b - a) / w };
  });
  const gap = (vals: number[]) => Math.max(...vals) - Math.min(...vals);
  const gapNational = gap(rows.map((r) => r.national)), gapNode = gap(rows.map((r) => r.node));
  const reasons = rows.filter((r) => r.change < -GROUP_DROP_MAX)
    .map((r) => `${r.label}: NDCG@5 falls ${(-r.change * 100).toFixed(2)} points below the national model`);
  if (gapNode - gapNational > GAP_GROWTH_MAX) reasons.push(`largest group gap grows ${((gapNode - gapNational) * 100).toFixed(2)} points`);
  return { rows, gapNational, gapNode, pass: reasons.length === 0, reasons };
}
