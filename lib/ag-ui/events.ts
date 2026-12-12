export const AGUI_PROTOCOL_VERSION = "1.0" as const;
export const EventType = {
  RUN_STARTED: "RUN_STARTED", RUN_FINISHED: "RUN_FINISHED", RUN_ERROR: "RUN_ERROR",
  STEP_STARTED: "STEP_STARTED", STEP_FINISHED: "STEP_FINISHED",
  TEXT_MESSAGE_START: "TEXT_MESSAGE_START", TEXT_MESSAGE_CONTENT: "TEXT_MESSAGE_CONTENT",
  TEXT_MESSAGE_END: "TEXT_MESSAGE_END", TOOL_CALL_START: "TOOL_CALL_START",
  TOOL_CALL_ARGS: "TOOL_CALL_ARGS", TOOL_CALL_END: "TOOL_CALL_END", TOOL_CALL_RESULT: "TOOL_CALL_RESULT",
  STATE_SNAPSHOT: "STATE_SNAPSHOT", STATE_DELTA: "STATE_DELTA",
  ACTIVITY_SNAPSHOT: "ACTIVITY_SNAPSHOT", ACTIVITY_DELTA: "ACTIVITY_DELTA", CUSTOM: "CUSTOM",
} as const;
export type EventType = keyof typeof EventType;

type Run = { threadId: string; runId: string };
type Patch = { path: string } & (
  | { op: "add" | "replace" | "test"; value: unknown }
  | { op: "remove" } | { op: "move" | "copy"; from: string }
);
type Activity = { messageId: string; activityType: string };
type Payload = {
  RUN_STARTED: Run & { protocolVersion: typeof AGUI_PROTOCOL_VERSION; parentRunId?: string };
  RUN_FINISHED: Run & { result?: unknown; outcome?: { type: "success" } };
  RUN_ERROR: { message: string; code?: string };
  STEP_STARTED: { stepName: string };
  STEP_FINISHED: { stepName: string };
  TEXT_MESSAGE_START: { messageId: string; role: "assistant" };
  TEXT_MESSAGE_CONTENT: { messageId: string; delta: string };
  TEXT_MESSAGE_END: { messageId: string };
  TOOL_CALL_START: { toolCallId: string; toolCallName: string; parentMessageId?: string };
  TOOL_CALL_ARGS: { toolCallId: string; delta: string };
  TOOL_CALL_END: { toolCallId: string };
  TOOL_CALL_RESULT: { messageId: string; toolCallId: string; content: string; role?: "tool" };
  STATE_SNAPSHOT: { snapshot: unknown };
  STATE_DELTA: { delta: Patch[] };
  ACTIVITY_SNAPSHOT: Activity & { content: Record<string, unknown>; replace?: boolean };
  ACTIVITY_DELTA: Activity & { patch: Patch[] };
  CUSTOM: { name: string; value: unknown };
};
export type AgUiEvent = { [K in EventType]: { type: K; timestamp?: number } & Payload[K] }[EventType];

export function event<K extends EventType>(type: K, payload: Payload[K]) {
  return { type, ...payload };
}

/** Omit absent envelope fields. Keep nulls in state, patch values and card data. */
export function encodeSseEvent(input: AgUiEvent): string {
  const fields = Object.entries(input).filter(([key, value]) =>
    value != null || key === "value" || key === "snapshot");
  return `data: ${JSON.stringify(Object.fromEntries(fields))}\n\n`;
}
