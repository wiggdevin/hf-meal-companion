/** Shared outcome union, block slot filter, and provenance/rules stamping. */
import type { MemoryOp } from "@/lib/coach/account-memory";
import { uiBlockSchema, type UiBlock } from "@/lib/coach/ui-blocks";
import type { CoachTurnResponse } from "@/lib/coach/types";
import { BY_APP, byModel, type Provenance } from "@/lib/provenance";
import { isOpenRouterModelId } from "@/lib/ai/models";
import { isRecord } from "@/lib/server/coach-helpers";

export type TurnBody = Omit<CoachTurnResponse, "threadId" | "messages">;
export type TurnOutcome =
  | { kind: "deflected"; content: string; toolCalls: unknown; body: TurnBody }
  | { kind: "history_recall"; content: string; toolCalls: unknown; synthesisModel: string; body: TurnBody }
  | { kind: "fast_path"; content: string; toolCalls: unknown; telemetry: () => Promise<void>; messages: "plain" | "full"; body: TurnBody; provenance: Provenance }
  | { kind: "model"; content: string; toolCalls: unknown; policyChecks: unknown[]; modelId: string; memory: readonly MemoryOp[]; body: TurnBody };

export function validatedBlocks(...candidates: (UiBlock | null)[]): UiBlock[] {
  const valid = candidates.flatMap((c) => { const p = uiBlockSchema.safeParse(c); return p.success ? [p.data] : []; });
  // At most one content block plus an optional server-chosen next_action_chip.
  return [valid.find((b) => b.kind !== "next_action_chip"), valid.find((b) => b.kind === "next_action_chip")].filter((b): b is UiBlock => b !== undefined);
}

export const outcomeProvenance = (o: TurnOutcome): Provenance =>
  o.kind === "model" ? byModel(isOpenRouterModelId(o.modelId) ? "coach-openrouter" : "coach")
    : o.kind === "history_recall" ? (o.synthesisModel ? byModel(isOpenRouterModelId(o.synthesisModel) ? "coach-openrouter" : "coach") : BY_APP)
    : o.kind === "fast_path" ? o.provenance : BY_APP;

export const stampProvenance = (toolCalls: unknown, provenance: Provenance, rules?: CoachTurnResponse["rules"]): unknown =>
  isRecord(toolCalls) ? { ...toolCalls, provenance, ...(rules === undefined ? {} : { rules }) } : toolCalls;
