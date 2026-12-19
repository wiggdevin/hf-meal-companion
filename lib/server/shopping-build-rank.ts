import "server-only";
/** POST /api/shopping/build/rank: Jev may only reorder admitted candidates; any failure keeps input order with BY_APP. */
import { z } from "zod";
import type { ScoreAnswer } from "@/lib/ai/jev-types";
import { SHOPPING_RANK_MAX, shoppingRankPayload } from "@/lib/ai/payloads";
import { systemOne } from "@/lib/ai/typesafe";
import { BY_APP, byJev, type Provenance } from "@/lib/provenance";

export const SHOPPING_RANK_PURPOSE = "shopping-build-rank";
export const RANK_JEV_DEADLINE_MS = 3_000;
export const RANK_MIN_CONFIDENCE = 0.6;
export const shoppingRankRequestSchema = z.object({
  candidates: z.array(z.object({ id: z.string().min(1).max(120), name: z.string().trim().min(1).max(160) }).strict())
    .min(1).max(SHOPPING_RANK_MAX).refine((list) => new Set(list.map((c) => c.id)).size === list.length, "candidate ids must be distinct"),
}).strict();
export type ShoppingRankRequest = z.infer<typeof shoppingRankRequestSchema>;
export type ShoppingRankResponse = { order: string[]; provenance: Provenance };
type RankAnswers = Record<string, ScoreAnswer>;
export type ShoppingRankPort = (payload: ReturnType<typeof shoppingRankPayload>, options: { userId?: string; deadlineMs?: number }) => Promise<RankAnswers | null>;

/** Keeps only ids present in `input`, once each in proposed order, then appends omitted input ids in order. */
export function reorderOnly(input: readonly string[], proposed: readonly unknown[]): string[] {
  const known = new Set(input);
  const seen = new Set<string>();
  const order: string[] = [];
  for (const id of proposed) if (typeof id === "string" && known.has(id) && !seen.has(id)) { seen.add(id); order.push(id); }
  for (const id of input) if (!seen.has(id)) { seen.add(id); order.push(id); }
  return order;
}
function proposedOrder(ids: readonly string[], answers: RankAnswers): string[] {
  return ids.map((id, index) => {
    const a = answers[`buy_${index}`];
    const ok = a !== undefined && Number.isFinite(a.score) && Number.isFinite(a.confidence) && a.confidence >= RANK_MIN_CONFIDENCE;
    return { id, index, score: ok ? a.score : null };
  }).filter((r): r is { id: string; index: number; score: number } => r.score !== null)
    .sort((a, b) => b.score - a.score || a.index - b.index).map((r) => r.id);
}
export async function rankShoppingCandidates(
  request: ShoppingRankRequest, userId: string, port: ShoppingRankPort = systemOne as unknown as ShoppingRankPort,
): Promise<ShoppingRankResponse> {
  const ids = request.candidates.map((c) => c.id);
  const plain: ShoppingRankResponse = { order: [...ids], provenance: BY_APP };
  let answers: RankAnswers | null;
  try { answers = await port(shoppingRankPayload({ names: request.candidates.map((c) => c.name) }), { userId, deadlineMs: RANK_JEV_DEADLINE_MS }); }
  catch { return plain; }
  if (!answers || typeof answers !== "object") return plain;
  const proposed = proposedOrder(ids, answers);
  return proposed.length === 0 ? plain : { order: reorderOnly(ids, proposed), provenance: byJev(SHOPPING_RANK_PURPOSE) };
}
