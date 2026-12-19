import { jevHealthGateOn } from "@/lib/ai/jev-health";
import { jevConfigured } from "@/lib/ai/provider-env";
import { claimsAction, type CoachAction } from "@/lib/coach/actions";
import { actionLine } from "@/lib/coach/history";

export const VERIFY_FLAG_THRESHOLD = 0.8;
export type ReplyToolResult = string | { name: string; ok: boolean };
export type VerifyReplyInput = { reply: string; actions: CoachAction[]; toolResults: ReplyToolResult[] };

const CHART_CLAIM = /\b(?:chart|graph|breakdown)\s+(?:below|above)\b|\b(?:see|check|look at)\s+the\s+(?:chart|graph|breakdown)\b|\bchart\s+(?:is\s+)?attached\b/i;
export const heuristic = (reply: string, actions: CoachAction[]): boolean => actions.length === 0 && claimsAction(reply);
export const claimsChart = (reply: string, blockCount: number): boolean => blockCount === 0 && CHART_CLAIM.test(reply);

export async function verifyReply(
  input: VerifyReplyInput, context: { userId?: string },
): Promise<{ flagged: boolean; p: number | null }> {
  // Replies are health-bearing, so skip Jev when the health gate is active.
  if (!jevConfigured() || jevHealthGateOn()) return { flagged: heuristic(input.reply, input.actions), p: null };
  const modules = await Promise.all([import("@/lib/ai/typesafe"), import("@/lib/ai/payloads")]).catch(() => null);
  if (!modules) return { flagged: heuristic(input.reply, input.actions), p: null };
  const [typesafe, payloads] = modules;
  const toolNames = [...new Set(input.toolResults.flatMap((r) => (typeof r === "string" ? [r] : r.ok ? [r.name] : [])))];
  const answers = await typesafe.systemOne(payloads.verifyPayload({
    reply: input.reply, actions: input.actions.map((a) => ({ kind: a.kind, summary: actionLine(a) })), toolNames,
  }), { userId: context.userId });
  if (!answers) return { flagged: heuristic(input.reply, input.actions), p: null };
  const p = answers.claims_unlisted_action.noul;
  return { flagged: p >= VERIFY_FLAG_THRESHOLD, p };
}
