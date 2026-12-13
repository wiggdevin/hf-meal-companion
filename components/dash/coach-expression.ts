import type { CoachShellState } from "@/components/coach/attachments/shell-state";
import type { ChatAction } from "@/lib/coach/chat-state";
import type { Expression } from "./companions";

/** Only claim an action is complete once the coach ledger settles it. */
export function coachExpression(
  state: CoachShellState,
  actions: readonly Pick<ChatAction, "status" | "messageId">[],
  replyJustArrived = false,
): Expression {
  const latest = state.messages.at(-1);
  if (state.typing) return latest?.attachments?.length ? "look" : "think";
  if (actions.some(({ status }) => status === "pending" || status === "undoing")) return "act";
  if (state.error) return "error";
  const current = actions.filter((action) => action.messageId === latest?.id);
  if (current.some(({ status }) => status === "failed")) return "error";
  if (state.draft || current.some(({ status }) => status === "proposed")) return "unsure";
  // A saved thread can end on an assistant reply indefinitely. Only a fresh send gets the success pulse.
  return replyJustArrived && latest?.role === "assistant" ? "done" : "idle";
}
