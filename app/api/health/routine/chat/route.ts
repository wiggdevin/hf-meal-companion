import { assertCoachEnabled } from "@/app/api/_api-route-a";
import { enforceRateLimit, noStoreAll, readJson, requestIp, requireUser } from "@/app/api/shopping/_route";
import { adminClient } from "@/lib/server/admin";
import { chatRequest, routineCoach } from "@/lib/server/routine-coach";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=30;

export const POST=(req:Request)=>noStoreAll(async()=>{
  assertCoachEnabled();
  await enforceRateLimit(`coach:pre:ip:${requestIp(req)}`,120,60);
  const {userId}=await requireUser(req);
  const body=await readJson(req,chatRequest,40*1024);
  return routineCoach(body,userId,adminClient());
});
