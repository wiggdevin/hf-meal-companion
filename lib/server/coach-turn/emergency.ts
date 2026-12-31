/** Somebody already took too much of a medicine. The reply always comes: a full chat list, a slow read or a failed save only costs its place in the history. */
import { TURN_REPLY_DEADLINE_MS } from "@/lib/coach/turn";
import type { CoachTurnResponse } from "@/lib/coach/types";
import { errMsg } from "@/lib/server/coach-helpers";
import { finish } from "@/lib/server/coach-turn/finish";
import { outcomeProvenance, type TurnOutcome } from "@/lib/server/coach-turn/outcome";
import { openTurn } from "@/lib/server/coach-turn/setup";
import type { StageDeps, Turn } from "@/lib/server/coach-turn/types";

/** Nobody waits longer than this, and the save after it, for a reply that needs no model. */
const EMERGENCY_REPLY_MS = 5_000;
/** Counted from here, so that a slow sign-in does not cost the reply its place in the history, and never past the limit of every turn. */
export function emergencyClock(deps: StageDeps): StageDeps {
  const at = Date.now(), arrived = deps.startedAt ?? at;
  return { ...deps, startedAt: arrived, replyDeadlineMs: Math.min(at - arrived + (deps.replyDeadlineMs ?? EMERGENCY_REPLY_MS), TURN_REPLY_DEADLINE_MS) };
}
/** The reply stays the last message on the screen when its real place in a chat could not be read. */
const LAST_SEQ = 2_147_483_646;

export async function answerEmergency(turn: Turn, outcome: TurnOutcome): Promise<CoachTurnResponse> {
  const { req } = turn;
  let threadId = req.threadId, seq = threadId === null ? 1 : LAST_SEQ;
  try {
    const opened = await openTurn(turn);
    if (opened.kind === "open") {
      seq = opened.turn.seq;
      return await finish(opened.turn, outcome);
    }
    // A first try that stopped halfway is stored as "Ask me again", which is no answer here.
    const { messages } = opened.response;
    if (messages.some((m) => m.role === "assistant" && m.content === outcome.content)) return opened.response;
    ({ threadId } = opened.response); seq = messages[0]?.seq ?? seq;
  } catch (e) {
    console.error("coach emergency reply not saved", { error: errMsg(e) });
  }
  return {
    threadId, ...outcome.body, messages: [
      { id: req.messageId, role: "user", content: req.text, seq },
      { id: turn.newId(), role: "assistant", content: outcome.content, seq: seq + 1, provenance: outcomeProvenance(outcome) },
    ],
  };
}
