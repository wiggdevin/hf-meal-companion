/** Serves POST /api/plan/ideas chips from a mocked coach turn (`postTurn({ chip: body })`). */
import type { Mock } from "vitest";
type TurnLike = { messages?: { role: string; content: string }[]; composed?: unknown[]; provenance?: unknown };
export const ideasFromTurn = (postTurn: Mock) => async (_account: unknown, body: { chip: string }) => {
  const turn = await postTurn({ chip: body }) as TurnLike;
  const message = turn.messages?.findLast((row) => row.role === "assistant")?.content;
  return {
    cards: turn.composed ?? [], chip: body.chip, serverMs: 1,
    provenance: turn.provenance ?? { ai: false, source: "app" }, ...(message ? { message } : {}),
  };
};
