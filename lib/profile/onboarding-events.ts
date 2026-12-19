import { z } from "zod";

export const ONBOARDING_EVENTS_MAX = 20;
export const ONBOARDING_EVENTS_BODY_MAX_BYTES = 16 * 1024;
export const ONBOARDING_EVENT_FLOW_VERSIONS = ["onboarding_v2"] as const;
export type OnboardingEventFlowVersion = (typeof ONBOARDING_EVENT_FLOW_VERSIONS)[number];
export const ONBOARDING_EVENT_KINDS = [
  "pilot_arm_assigned", "step_entered", "step_left", "step_abandoned", "question_entered", "question_left",
] as const;
export type OnboardingEventKind = (typeof ONBOARDING_EVENT_KINDS)[number];
export const ONBOARDING_EVENT_STEPS = ["intro", "facts", "allergy", "foods", "reward", "done"] as const;
export type OnboardingEventStep = (typeof ONBOARDING_EVENT_STEPS)[number];
// Mirrors ONBOARDING_FACT_KEYS without importing coach answer shapes.
export const ONBOARDING_EVENT_QUESTIONS = [
  "goal", "sex", "birthYear", "heightCm", "weightKg", "activity", "dietFlags", "cookingEffort",
] as const;
export type OnboardingEventQuestion = (typeof ONBOARDING_EVENT_QUESTIONS)[number];
export const ONBOARDING_EVENT_PILOT_ARMS = ["control", "treatment"] as const;
export type OnboardingEventPilotArm = (typeof ONBOARDING_EVENT_PILOT_ARMS)[number];
const duration = z.number().int().min(0).max(24 * 60 * 60 * 1000);
const base = {
  clientEventId: z.uuid(), at: z.iso.datetime({ offset: true }), flowVersion: z.enum(ONBOARDING_EVENT_FLOW_VERSIONS),
};
export const OnboardingEvent = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("pilot_arm_assigned"), pilotArm: z.enum(ONBOARDING_EVENT_PILOT_ARMS) }).strict(),
  z.object({ ...base, kind: z.literal("step_entered"), step: z.enum(ONBOARDING_EVENT_STEPS) }).strict(),
  z.object({ ...base, kind: z.literal("step_left"), step: z.enum(ONBOARDING_EVENT_STEPS), durationMs: duration }).strict(),
  z.object({ ...base, kind: z.literal("step_abandoned"), step: z.enum(ONBOARDING_EVENT_STEPS), durationMs: duration }).strict(),
  z.object({ ...base, kind: z.literal("question_entered"), question: z.enum(ONBOARDING_EVENT_QUESTIONS) }).strict(),
  z.object({ ...base, kind: z.literal("question_left"), question: z.enum(ONBOARDING_EVENT_QUESTIONS), durationMs: duration }).strict(),
]);
export type OnboardingEvent = z.infer<typeof OnboardingEvent>;
export const OnboardingEventBatch = z.object({
  events: z.array(OnboardingEvent).min(1).max(ONBOARDING_EVENTS_MAX),
}).strict();
export function onboardingEventRow(event: OnboardingEvent): Record<string, unknown> {
  return {
    client_event_id: event.clientEventId, at: event.at, flow_version: event.flowVersion, kind: event.kind,
    step: "step" in event ? event.step : null,
    question: "question" in event ? event.question : null,
    pilot_arm: "pilotArm" in event ? event.pilotArm : null,
    duration_ms: "durationMs" in event ? event.durationMs : null,
  };
}
