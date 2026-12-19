import { z } from "zod";
import { decideProposal, ProposalConflictError } from "@/lib/server/proposals";
import { requireUser, readJson, enforceRateLimit, requestIp, parseUuid, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const bodySchema = z.object({ decision: z.enum(["approve", "reject"]), expectedStatus: z.literal("pending") });
export const POST = (req: Request, ctx: { params: Promise<{ id: string }> }) => route(async () => {
  await enforceRateLimit(`proposals:decide:ip:${requestIp(req)}`, 30, 60);
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`proposals:decide:${userId}`, 30, 60);
  const id = parseUuid((await ctx.params).id, "proposal id");
  return decideProposal(client, userId, id, await readJson(req, bodySchema, 4096));
}, {
  onError: (e) => (e instanceof ProposalConflictError
    ? Response.json({ error: "conflict", message: "This proposal was already decided.", current: e.current }, { status: 409 })
    : null),
});
