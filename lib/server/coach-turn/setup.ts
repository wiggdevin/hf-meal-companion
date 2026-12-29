/** Turn clocks, parallel setup reads (replay, thread, seq), budget reservation, and health-context gate. */
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ATTESTATION_REFUSED_CODE, healthContextRefused } from "@/lib/ai/attestation";
import { COACH_MODEL_ID } from "@/lib/ai/models";
import { ASSISTANT_NAME } from "@/lib/brand";
import { asksMedicineEmergency } from "@/lib/coach/medicine-questions";
import { questionOnly } from "@/lib/coach/source";
import { TURN_REPLY_DEADLINE_MS, TURN_SAVE_DEADLINE_MS } from "@/lib/coach/turn";
import { threadKindFor, type CoachTurnRequest, type CoachTurnResponse } from "@/lib/coach/types";
import { HttpError } from "@/lib/server/auth";
import { reserveTurn } from "@/lib/server/coach";
import { assertChatCapacity, nextSeq, persist, resolveThread, storedTurn, threadHistory, type MessageRow } from "@/lib/server/coach-threads";
import { accountClock } from "@/lib/server/day-context";
import { readRulesUnder, type RulesReading } from "@/lib/server/rules-stamp";
import { beforeDeadline, LATE, settle, TIMEOUT_MESSAGE, unwrap, type Settled } from "@/lib/server/coach-turn/deadline";
import type { OpenTurn, SaveArgs, StageDeps, Turn } from "@/lib/server/coach-turn/types";

export type ThreadHistory = Awaited<ReturnType<typeof threadHistory>>;
export type Started = { profile: Promise<Settled<RulesReading>>; history: Promise<ThreadHistory> };

const requireInTime = async <T>(start: () => Promise<T>, deadlineAt: number): Promise<T> => {
  const result = await beforeDeadline(start, deadlineAt);
  if (result === LATE) throw new HttpError(503, "timeout", TIMEOUT_MESSAGE);
  return result;
};

export function startTurn(client: SupabaseClient, admin: SupabaseClient, userId: string, req: CoachTurnRequest, deps: StageDeps): Turn {
  const realStartedAt = deps.startedAt ?? Date.now();
  const replyDeadlineAt = realStartedAt + (deps.replyDeadlineMs ?? TURN_REPLY_DEADLINE_MS);
  const saveDeadlineAt = replyDeadlineAt + (TURN_SAVE_DEADLINE_MS - TURN_REPLY_DEADLINE_MS);
  const now = deps.now ?? (() => Date.now()), newId = deps.newId ?? (() => randomUUID());
  const clock = accountClock(req, now());
  const save = (...a: SaveArgs): Promise<MessageRow[]> => requireInTime(
    () => persist(a[0], a[1], a[2], a[3], a[4], threadKindFor(req.surface, req.scope), admin, a[5]), saveDeadlineAt);
  return { client, admin, userId, req, question: questionOnly(req.text), deps, now, newId, clock, today: clock.date, realStartedAt, replyDeadlineAt, saveDeadlineAt, save };
}

export async function openTurn(turn: Turn): Promise<{ kind: "replay"; response: CoachTurnResponse } | { kind: "open"; turn: OpenTurn; started: Started }> {
  const { client, admin, userId, req, now, newId, replyDeadlineAt } = turn;
  const newThreadId = req.threadId === null ? newId() : null, kind = threadKindFor(req.surface, req.scope);
  const profileStarted = settle(readRulesUnder(client, userId, new Date(now())));
  const historyStarted = threadHistory(client, req.threadId).catch(() => ({ summary: null, messages: [] as ThreadHistory["messages"], pendingDraft: null }));
  const [storedRead, threadRead, seqRead] = await requireInTime(() => Promise.all([
    settle(storedTurn(client, admin, userId, req.messageId, { provider: "gemini", modelId: "" }, { threadId: req.threadId, kind })),
    settle(resolveThread(client, userId, req.threadId, () => newThreadId as string, kind)),
    settle(nextSeq(client, req.threadId ?? newThreadId as string)),
  ]), replyDeadlineAt);
  const stored = unwrap(storedRead);
  if (stored) return { kind: "replay", response: stored };
  if (req.threadId === null && !req.surface) await requireInTime(() => assertChatCapacity(client, userId), replyDeadlineAt);
  const threadId = unwrap(threadRead), seq = unwrap(seqRead);
  // Reserve after replay/capacity/thread checks. An emergency reply runs no model, so it spends no turn.
  if (!asksMedicineEmergency(turn.question)) await requireInTime(() => reserveTurn(userId), replyDeadlineAt);
  const base = { thread_id: threadId, user_id: userId };
  const userRow: MessageRow = { ...base, id: req.messageId, role: "user", content: req.text, seq,
    tool_calls: [], policy_checks: [], deflected: false, model_id: null, ai_call_id: null };
  return { kind: "open", turn: { ...turn, threadId, seq, base, userRow }, started: { profile: profileStarted, history: historyStarted } };
}

export async function passHealthGate(turn: OpenTurn, started: Started): Promise<RulesReading> {
  const read = unwrap(await requireInTime(() => started.profile, turn.replyDeadlineAt));
  if (healthContextRefused(read.profile, COACH_MODEL_ID)) {
    throw new HttpError(503, ATTESTATION_REFUSED_CODE, `Your conditions and notes cannot reach ${ASSISTANT_NAME} until the provider's retention terms are recorded.`);
  }
  return read;
}
