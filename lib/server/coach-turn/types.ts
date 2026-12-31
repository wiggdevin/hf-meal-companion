/** Shared types across coach-turn stages. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ZodType } from "zod";
import type { MemoryOp } from "@/lib/coach/account-memory";
import type { BlockHydrationContext } from "@/lib/coach/blocks";
import type { HistorySource } from "@/lib/coach/history-recall";
import type { classifyIntent } from "@/lib/coach/intent";
import type { verifyReply } from "@/lib/coach/verify";
import type { ExecutorPorts } from "@/lib/coach/executors";
import type { TurnStep } from "@/lib/coach/turn";
import type { CoachTurnRequest } from "@/lib/coach/types";
import type { ReplyCheckPorts } from "@/lib/server/reply-check";
import type { AttachmentTurnDeps } from "@/lib/server/coach-attachments";
import type { startPersistedCoachSanity } from "@/lib/server/coach-sanity";
import type { accountClock } from "@/lib/server/day-context";
import type { LogEntryExistsPort } from "@/lib/server/coach-unlogged-meal";
import type { MessageRow, persist } from "@/lib/server/coach-threads";
import type { DraftSink } from "@/lib/server/coach-turn/draft";

export type SaveArgs = Parameters<typeof persist> extends [infer C, infer T, infer R, infer N, infer S, ...unknown[]] ? [C, T, R, N, S?, (readonly MemoryOp[])?] : never;
export type StageDeps = {
  ports?: Partial<ExecutorPorts>; now?: () => number; newId?: () => string;
  classifyIntent?: typeof classifyIntent; verifyReply?: typeof verifyReply;
  sanity?: (...args: Parameters<typeof startPersistedCoachSanity> extends [...infer Head, unknown] ? Head : never) => ReturnType<typeof startPersistedCoachSanity>;
  attachment?: Pick<AttachmentTurnDeps, "propose">; blocks?: Pick<BlockHydrationContext, "weightUnit" | "readBody">;
  replyCheck?: Partial<ReplyCheckPorts>; logEntryExists?: LogEntryExistsPort;
  /** A connected app asks, not the person: what the coach remembers about them stays out of the turn. */
  connected?: boolean;
  wallClockMs?: number; replyDeadlineMs?: number; startedAt?: number; draft?: DraftSink; signal?: AbortSignal;
};
export type Turn = {
  client: SupabaseClient; admin: SupabaseClient; userId: string; req: CoachTurnRequest;
  /** What the person wrote: `req.text` without the recipe or post that went with it. Read this for what they want or said. */
  question: string;
  deps: StageDeps; now: () => number; newId: () => string; clock: ReturnType<typeof accountClock>; today: string;
  realStartedAt: number; replyDeadlineAt: number; saveDeadlineAt: number; save: (...args: SaveArgs) => Promise<MessageRow[]>;
};
export type OpenTurn = Turn & { threadId: string; seq: number; base: { thread_id: string; user_id: string }; userRow: MessageRow };
export type CoachModel = {
  responseSchema: ZodType<TurnStep>;
  synthesizeHistory: (sources: HistorySource[]) => Promise<unknown>;
  step: (modelId: string, transcript: string[], remainingMs: number, onText?: (raw: string) => void) => Promise<TurnStep>;
};
