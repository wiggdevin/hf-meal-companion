/** GET /api/nutrition/life-stage — the pregnancy and breastfeeding this account has recorded, for the reference values on Today. */
import type { LifeStage } from "@/lib/nutrients/dri";
import { readTargetEligibility } from "@/lib/server/target-eligibility";
import { requireUser, enforceRateLimit, noStoreAll } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`nutrition:life-stage:${userId}`, 60, 60);
  const { holds } = await readTargetEligibility(client, userId, new Date().toISOString().slice(0, 10));
  return { stages: holds.filter((h): h is LifeStage => h === "pregnancy" || h === "breastfeeding") };
});
