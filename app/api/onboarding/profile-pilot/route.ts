import { profilePilotEnabled } from "@/lib/server/profile-pilot";
import { requireUser, privateRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => privateRoute(async () => ({
  enabled: profilePilotEnabled((await requireUser(req)).userId),
}));
