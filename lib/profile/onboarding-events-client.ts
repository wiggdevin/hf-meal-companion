"use client";
import {
  accountFetch, accountHandle, currentAccountOrNull, onAccountGone, type AccountHandle,
} from "@/lib/device/account";
import {
  ONBOARDING_EVENTS_MAX, type OnboardingEvent, type OnboardingEventFlowVersion,
  type OnboardingEventPilotArm, type OnboardingEventQuestion, type OnboardingEventStep,
} from "@/lib/profile/onboarding-events";

const FLOW_VERSION: OnboardingEventFlowVersion = "onboarding_v2";
export type OnboardingEventInput =
  | { kind: "pilot_arm_assigned"; pilotArm: OnboardingEventPilotArm }
  | { kind: "step_entered"; step: OnboardingEventStep }
  | { kind: "step_left"; step: OnboardingEventStep; durationMs: number }
  | { kind: "step_abandoned"; step: OnboardingEventStep; durationMs: number }
  | { kind: "question_entered"; question: OnboardingEventQuestion }
  | { kind: "question_left"; question: OnboardingEventQuestion; durationMs: number };
type QueuedEvent = { event: OnboardingEvent; userId: string };
let queue: QueuedEvent[] = [];
let listenersBound = false;
let goneUnbind: (() => void) | null = null;
let inFlight: Promise<void> | null = null;
function bindFlushListeners(): void {
  // Bind queue lifetime to the active account so events never leak across switches.
  goneUnbind ??= onAccountGone(() => { queue = []; });
  if (listenersBound || typeof window === "undefined") return;
  listenersBound = true;
  const flush = () => { void flushOnboardingEvents(); };
  window.addEventListener("pagehide", flush);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
  }
}

export function queueOnboardingEvent(input: OnboardingEventInput, now: Date = new Date()): void {
  try {
    const userId = currentAccountOrNull()?.userId;
    if (!userId) return;
    queue.push({
      userId,
      event: { ...input, clientEventId: crypto.randomUUID(), at: now.toISOString(), flowVersion: FLOW_VERSION } as OnboardingEvent,
    });
    bindFlushListeners();
  } catch { /* telemetry must never break the screen */ }
}

export function queuedOnboardingEvents(): readonly OnboardingEvent[] {
  return queue.map((q) => q.event);
}

export function clearOnboardingEventQueue(): void {
  queue = [];
}

async function flushOnce(opts: { fetchImpl?: typeof fetch; account?: AccountHandle }): Promise<void> {
  if (queue.length === 0) return;
  let h: AccountHandle;
  try { h = opts.account ?? accountHandle(); } catch { queue = []; return; }
  queue = queue.filter((q) => q.userId === h.userId);
  while (queue.length > 0) {
    const batch = queue.slice(0, ONBOARDING_EVENTS_MAX);
    queue = queue.slice(batch.length);
    try {
      await accountFetch(h, "/api/onboarding/events", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ events: batch.map((q) => q.event) }),
      }, { budget: "timings", fetchImpl: opts.fetchImpl });
    } catch { /* fire-and-forget: drop failed batches */ }
  }
}

export function flushOnboardingEvents(
  opts: { fetchImpl?: typeof fetch; account?: AccountHandle } = {},
): Promise<void> {
  const run = (inFlight ?? Promise.resolve()).catch(() => {}).then(() => flushOnce(opts));
  const settled = run.catch(() => {}).finally(() => { if (inFlight === settled) inFlight = null; });
  inFlight = settled;
  return settled;
}
