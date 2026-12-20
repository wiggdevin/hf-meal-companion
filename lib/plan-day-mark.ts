import { savePlanDay } from "@/lib/plan-day-client";
import type { StoredDay } from "@/lib/types";
export function saveDayComplete(date: string, complete: boolean): Promise<StoredDay> {
  return savePlanDay(date, { dayCompleteAt: complete ? new Date().toISOString() : null });
}
