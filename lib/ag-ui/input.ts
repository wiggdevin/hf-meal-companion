import { z } from "zod";
import { AGUI_PROTOCOL_VERSION } from "./events";

const id = z.string().trim().min(1).max(256);
const part = z.union([z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.enum(["image", "document", "audio", "video", "binary"]) })]);
const message = z.object({
  id, role: z.enum(["user", "assistant", "system", "developer", "tool", "activity", "reasoning"]),
  content: z.union([z.string(), z.array(part), z.record(z.string(), z.unknown())]).nullish(),
});
export const runAgentInputSchema = z.object({
  threadId: id, runId: id, parentRunId: id.nullish(),
  protocolVersion: z.literal(AGUI_PROTOCOL_VERSION).nullish(),
  messages: z.array(message).min(1).transform(rows => rows.filter(m => m.role !== "activity")),
  state: z.unknown().optional(), forwardedProps: z.unknown().optional(),
  tools: z.array(z.object({ name: id, description: z.string(), parameters: z.unknown() })).nullish(),
  context: z.array(z.object({ description: z.string(), value: z.string() })).nullish(),
  resume: z.array(z.object({ interruptId: id, status: z.enum(["resolved", "cancelled"]),
    payload: z.unknown().optional(), metadata: z.record(z.string(), z.unknown()).optional() })).nullish(),
});
export type RunAgentInput = z.output<typeof runAgentInputSchema>;

/** This endpoint accepts a new text turn only. A replayed tool result cannot trigger a turn. */
export function userText(input: RunAgentInput): string | null {
  const last = input.messages.at(-1);
  if (last?.role !== "user") return null;
  const content = last.content;
  const text = typeof content === "string" ? content : Array.isArray(content)
    ? content.map(p => p.type === "text" ? p.text : "").join("") : "";
  const trimmed = text.trim();
  return trimmed && trimmed.length <= 2000 ? trimmed : null;
}
