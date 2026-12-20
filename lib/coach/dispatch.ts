import { lookupTool, type CoachTool, type ToolName } from "@/lib/coach/registry";
import { sanitizeText, type Untrusted } from "@/lib/coach/envelope";

export type ToolResult = { name: ToolName; ok: true; data: Untrusted } | { name: ToolName; ok: false; error: string };
export type ArgIssue = { path: string; code: string };
export type ValidatedCall = { ok: true; tool: CoachTool; args: unknown } | { ok: false; error: string; issues?: ArgIssue[] };

export const UNKNOWN_TOOL_PREFIX = "unknown_tool: ";
export const INVALID_ARGS_PREFIX = "invalid_arguments: ";
const echo = (name: string) => sanitizeText(String(name)).slice(0, 64);

/** Validates against REGISTRY; returns zod's stripped `parsed.data` so injected keys never reach executors. */
export function validateToolCall(name: string, rawArgs: unknown): ValidatedCall {
  const tool = lookupTool(name);
  if (!tool) return { ok: false, error: `${UNKNOWN_TOOL_PREFIX}${echo(name)}` };
  const parsed = tool.input.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    const issues = parsed.error.issues.slice(0, 8).map((i) => ({ path: i.path.join(".") || "(root)", code: String(i.code) }));
    return { ok: false, error: `${INVALID_ARGS_PREFIX}${echo(detail)}`, issues };
  }
  return { ok: true, tool, args: parsed.data };
}
