import type { StoredDay } from "@/lib/types";

/** Mark a day as synced from normalized `plan_days` so legacy snapshots cannot overwrite plan fields. */
export const withPlanAuthority = (day: StoredDay): StoredDay & { _normalizedPlan: true } =>
  ({ ...day, _normalizedPlan: true });
