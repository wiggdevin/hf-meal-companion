import { tasteChipsEnabled } from "@/lib/server/taste-flag";
import { jsonRoute, PRIVATE_NO_STORE, requireUser } from "../../_route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (req: Request): Promise<Response> => jsonRoute(async () => {
  await requireUser(req);
  return { enabled: tasteChipsEnabled() };
}, PRIVATE_NO_STORE);
