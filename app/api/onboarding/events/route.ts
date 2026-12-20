import { ONBOARDING_EVENTS_BODY_MAX_BYTES, OnboardingEventBatch } from "@/lib/profile/onboarding-events";
import { OnboardingEventStoreError, recordOnboardingEvents } from "@/lib/server/onboarding-events";
import { requireUser, readJson, enforceRateLimit, requestIp, noStoreAll } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** POST /api/onboarding/events — always answers 202 so event-store failures never block onboarding. */
export const POST = (req: Request) => noStoreAll(async () => {
  await enforceRateLimit(`onboarding-events:pre:ip:${requestIp(req)}`, 120, 60);
  const { userId } = await requireUser(req);
  await enforceRateLimit(`onboarding-events:${userId}`, 60, 60);
  const { events } = await readJson(req, OnboardingEventBatch, ONBOARDING_EVENTS_BODY_MAX_BYTES);
  try {
    const result = await recordOnboardingEvents(userId, events);
    return { accepted: result.inserted + result.duplicates, rejected: result.rejected };
  } catch (error) {
    console.warn("onboarding events: insert failed; answered 202", {
      code: error instanceof OnboardingEventStoreError ? error.code : "unexpected",
      events: events.length,
    });
    return { accepted: 0, rejected: events.length };
  }
}, 202);
