import type { CoachShellState } from "@/components/coach/attachments/shell-state";
import type { ChatAction } from "@/lib/coach/chat-state";
import type { Expression } from "./companions";

export function coachExpression(
  state: CoachShellState,
  actions: readonly Pick<ChatAction, "status" | "messageId">[],
  replyJustArrived = false,
): Expression {
  const latest = state.messages.at(-1);
  if (state.typing) return latest?.attachments?.length ? "look" : "think";
  if (actions.some((a) => a.status === "pending" || a.status === "undoing")) return "act";
  if (state.error) return "error";
  const current = actions.filter((a) => a.messageId === latest?.id);
  if (current.some((a) => a.status === "failed")) return "error";
  if (state.draft || current.some((a) => a.status === "proposed")) return "unsure";
  return replyJustArrived && latest?.role === "assistant" ? "done" : "idle";
}
