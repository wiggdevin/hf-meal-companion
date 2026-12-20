import type { CoachAttachment } from "@/lib/coach/attachments";
import { nextChatState, type ChatEvent, type ChatMessage, type ChatState } from "@/lib/coach/chat-state";
import type { CoachMessageView } from "@/lib/coach/message-view";
import type { LogDraftBlockV1 } from "@/lib/coach/ui-blocks";
export type CoachShellMessage = ChatMessage & Partial<Pick<CoachMessageView, "attachments" | "blocks" | "createdAt">>;
export type CoachShellState = Omit<ChatState, "messages"> & { messages: CoachShellMessage[] };
type SendEvent = Omit<Extract<ChatEvent, { type: "send" }>, "type"> & { type: "send"; attachment?: CoachAttachment };
export type CoachShellEvent = Exclude<ChatEvent, { type: "send" }> | SendEvent | {
  type: "block_status"; blockId: string; status: LogDraftBlockV1["status"]; entryIds?: string[];
};
export function nextCoachShellState(state: CoachShellState, event: CoachShellEvent): CoachShellState {
  if (event.type === "block_status") return { ...state, messages: state.messages.map((m) => ({ ...m,
    blocks: m.blocks?.map((b) => {
      if (b.kind !== "log_draft" || b.id !== event.blockId) return b;
      const { entryIds: _e, ...rest } = b;
      return { ...rest, status: event.status, ...(event.entryIds === undefined ? {} : { entryIds: event.entryIds }) };
    }) })) };
  if (event.type === "send") {
    const next = nextChatState(state, event) as CoachShellState;
    return event.attachment ? { ...next, messages: next.messages.map((m) =>
      m.id === event.messageId ? { ...m, attachments: [event.attachment!] } : m) } : next;
  }
  if (event.type === "turn") {
    const local = new Map(state.messages.filter((m) => m.attachments?.length).map((m) => [m.id, m]));
    const messages: CoachShellMessage[] = event.response.messages.map((m) => {
      const p = local.get(m.id);
      return p?.attachments?.length && !m.attachments?.length
        ? { ...m, attachments: p.attachments, pending: false } : { ...m, pending: false };
    });
    for (const p of local.values()) if (p.pending && !messages.some((m) => m.id === p.id)) messages.push({ ...p, pending: false });
    messages.sort((a, b) => a.seq - b.seq);
    return nextChatState(state, { ...event, response: { ...event.response, messages } }) as CoachShellState;
  }
  return nextChatState(state, event) as CoachShellState;
}
