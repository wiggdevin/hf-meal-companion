import "server-only";
import { dayCompletenessPayload } from "@/lib/ai/payloads";
import { systemOne } from "@/lib/ai/typesafe";
import { DAY_COMPLETENESS_THRESHOLD, type DayCompletenessState } from "@/lib/day-completeness";

export type DayCompletenessPort = typeof systemOne;

export async function judgeDayCompleteness(
  state: DayCompletenessState, userId: string, port: DayCompletenessPort = systemOne,
): Promise<boolean> {
  try {
    const p = (await port(dayCompletenessPayload(state), { deadlineMs: 2_500, userId }))?.day_incomplete?.noul;
    return typeof p === "number" && Number.isFinite(p) && p > DAY_COMPLETENESS_THRESHOLD;
  } catch { return false; }
}
