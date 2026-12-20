import { rebalanceAccessEnabled } from "@/lib/server/rebalance-access";
import { requireUser, privateRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => privateRoute(async () => ({
  enabled: rebalanceAccessEnabled((await requireUser(req)).userId),
}));
