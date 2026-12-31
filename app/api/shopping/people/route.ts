/** GET /api/shopping/people: who shops from one list together with this account (`ListPeople`).
 *  POST: one change: make or end the link, join, leave, or take somebody off. Answers the new state, and the code of a new link this one time. */
import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { endLink, joinList, leaveList, makeLink, readPeople, takeOff } from "@/lib/server/list-people";
import { enforceRateLimit, PRIVATE_NO_STORE, readJson, requestIp, requireRecipeUser, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Body = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("link") }), z.strictObject({ action: z.literal("end") }), z.strictObject({ action: z.literal("leave") }),
  z.strictObject({ action: z.literal("join"), code: z.string().max(100) }), z.strictObject({ action: z.literal("remove"), personId: z.uuid() }),
]);
/** How often in ten minutes. */
const LIMIT = { link: 20, end: 20, leave: 20, join: 10, remove: 20 } as const;
const answer = (fn: () => Promise<unknown>) => route(fn, { cache: PRIVATE_NO_STORE, cacheErrors: true });

export const GET = (req: Request) => answer(async () => {
  const { userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-people:${userId}`, 60, 60);
  return { people: await readPeople(adminClient(), userId) };
});
export const POST = (req: Request) => answer(async () => {
  await enforceRateLimit(`shopping-people:pre:ip:${requestIp(req)}`, 60, 60);
  const { userId } = await requireRecipeUser(req), body = await readJson(req, Body, 1_000), admin = adminClient();
  await enforceRateLimit(`shopping-people-${body.action}:${userId}`, LIMIT[body.action], 600);
  let code: string | undefined;
  switch (body.action) {
    case "link": code = await makeLink(admin, userId); break;
    case "end": await endLink(admin, userId); break;
    case "join": await joinList(admin, userId, body.code); break;
    case "leave": await leaveList(admin, userId); break;
    case "remove": await takeOff(admin, userId, body.personId); break;
  }
  return { people: await readPeople(admin, userId), ...(code === undefined ? {} : { code }) };
});
