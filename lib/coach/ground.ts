import { actionSpecFor, type CoachAction, type CoachActionInput } from "@/lib/coach/actions";
import { confirmSeveralDays } from "@/lib/coach/actions/confirm";
import type { GroundActionPorts, GroundKit, GroundOutcome } from "@/lib/coach/actions/spec";
import type { ConstraintProfile } from "@/lib/policy/constraints";

export type { GroundActionPorts } from "@/lib/coach/actions/spec";
export type GroundActionsResult = { actions: CoachAction[]; clarifications: string[] };

/** Grounds inputs concurrently while preserving input order for errors, clarifications, and action ids. */
export async function groundActions(
  userId: string, inputs: CoachActionInput[], profile: ConstraintProfile, ports: GroundActionPorts,
): Promise<GroundActionsResult> {
  let entries: Promise<Map<string, string>> | null = null;
  const kit: GroundKit = { userId, profile, ports, workouts: [], asked: inputs, knownEntries: () => (ports.knownEntries ? (entries ??= ports.knownEntries(userId)) : null) };
  const settled = await Promise.allSettled(inputs.map(async (input) => {
    const spec = actionSpecFor(input.kind);
    if (!spec) throw new Error(`coach action kind ${input.kind} is not registered`);
    return spec.ground(input, kit) as Promise<GroundOutcome<CoachAction>>;
  }));
  const actions: CoachAction[] = [], clarifications: string[] = [];
  for (const result of settled) {
    if (result.status === "rejected") throw result.reason;
    clarifications.push(...result.value.clarifications);
    if (result.value.action) actions.push(result.value.action(ports.newActionId()));
  }
  return { actions: confirmSeveralDays(actions), clarifications };
}

export async function groundAndExpandActions(
  userId: string, inputs: CoachActionInput[], profile: ConstraintProfile, ports: GroundActionPorts,
): Promise<GroundActionsResult> {
  const grounded = await groundActions(userId, inputs, profile, ports);
  const actions: CoachAction[] = [], clarifications = [...grounded.clarifications];
  for (const action of grounded.actions) {
    const expanded = actionSpecFor(action.kind)?.expand?.(action);
    if (!expanded) actions.push(action);
    else if ("clarification" in expanded) clarifications.push(expanded.clarification);
    else actions.push(expanded.action as CoachAction);
  }
  return { actions: confirmSeveralDays(actions), clarifications };
}
