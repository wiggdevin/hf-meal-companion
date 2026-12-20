import { recipeAccessEnabled } from "@/lib/server/recipe-access";
import { requireUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreRoute(async () => ({
  enabled: recipeAccessEnabled((await requireUser(req)).userId),
}));
