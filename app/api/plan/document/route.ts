import { documentRequestSchema, documentResultSchema, MAX_DOCUMENT_BODY } from "@/lib/plan/document-types";
import { adminClient } from "@/lib/server/admin";
import { rateLimitKey } from "@/lib/server/capture-rate-limit";
import { readDocument } from "@/lib/server/plan-document";
import { requireUser, readJson, enforceRateLimit, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];
export const maxDuration = 60;
export async function POST(req: Request): Promise<Response> {
  return route(async () => {
    await enforceRateLimit(rateLimitKey(req, "plan:document"), 20, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`plan:document:user:${userId}`, 8, 60);
    const body = await readJson(req, documentRequestSchema, MAX_DOCUMENT_BODY);
    const result = await readDocument(adminClient(), client, userId, body);
    const checked = documentResultSchema.safeParse(result);
    if (!checked.success) {
      console.error("plan document result outside the phone's schema", {
        paths: checked.error.issues.slice(0, 5).map((issue) => issue.path.join(".")),
      });
      return Response.json({ message: "Couldn’t read that file. Try again." }, { status: 502 });
    }
    return result;
  });
}
