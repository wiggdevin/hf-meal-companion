import "server-only";
// Service-role writer behind POST /api/onboarding/events; RPC validates shapes and deduplicates client_event_id.
import { onboardingEventRow, type OnboardingEvent } from "@/lib/profile/onboarding-events";
import { adminClient } from "@/lib/server/admin";

type OnboardingEventStoreResult = { inserted: number; duplicates: number; rejected: number };

export class OnboardingEventStoreError extends Error {
  constructor(public readonly code: string) {
    super(`record_onboarding_events_for failed (${code})`);
    this.name = "OnboardingEventStoreError";
  }
}

const nonNegInt = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);

export async function recordOnboardingEvents(userId: string, events: readonly OnboardingEvent[]): Promise<OnboardingEventStoreResult> {
  const { data, error } = await adminClient().rpc("record_onboarding_events_for", { p_user_id: userId, p_events: events.map(onboardingEventRow) });
  if (error) throw new OnboardingEventStoreError(error.code ?? "unknown");
  const row = (Array.isArray(data) ? data[0] : data) as Partial<OnboardingEventStoreResult> | null;
  const [inserted, duplicates, rejected] = [nonNegInt(row?.inserted), nonNegInt(row?.duplicates), nonNegInt(row?.rejected)];
  if (inserted === null || duplicates === null || rejected === null) throw new OnboardingEventStoreError("bad_result");
  return { inserted, duplicates, rejected };
}
