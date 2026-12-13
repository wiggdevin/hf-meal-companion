import type { CoachShellState } from "@/components/coach/attachments/shell-state";
import type { ChatAction } from "@/lib/coach/chat-state";
import type { Expression } from "./companions";

/** Only claim an action is complete once the coach ledger settles it. */
export function coachExpression(state: CoachShellState, actions: readonly Pick<ChatAction, "status" | "messageId">[]): Expression {
  const latest = state.messages.at(-1);
  if (state.typing) return latest?.attachments?.length ? "look" : "think";
  if (actions.some(({ status }) => status === "pending" || status === "undoing")) return "act";
  if (state.error) return "error";
  const last = actions.findLast((action) => action.messageId === latest?.id);
  if (last?.status === "failed") return "error";
  if (last?.status === "proposed" || state.draft) return "unsure";
  return latest?.role === "assistant" ? "done" : "idle";
}
