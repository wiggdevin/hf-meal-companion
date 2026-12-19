import "server-only";
// Service-role reader for GET /api/ops/metrics (returns suppressed aggregates only).
import { adminClient } from "@/lib/server/admin";

class OpsMetricsError extends Error {
  constructor(public readonly code: string) {
    super(`ops_metrics_snapshot failed (${code})`);
    this.name = "OpsMetricsError";
  }
}

const OPS_DAYS_DEFAULT = 30;

export function parseDays(raw: string | null): number {
  const text = raw?.trim() ?? "";
  return /^[+-]?\d+$/.test(text) ? Math.min(90, Math.max(1, Number(text))) : OPS_DAYS_DEFAULT;
}

export async function opsMetricsSnapshot(days: number): Promise<unknown> {
  const { data, error } = await adminClient().rpc("ops_metrics_snapshot", { p_days: days });
  if (error) throw new OpsMetricsError(error.code ?? "unknown");
  if (data === null || typeof data !== "object") throw new OpsMetricsError("bad_shape");
  return data;
}
