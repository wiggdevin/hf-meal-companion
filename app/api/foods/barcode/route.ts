import { after } from "next/server";
import { z } from "zod";
import { normalizeGtin } from "@/lib/barcode/gtin";
import { readAppCapabilities } from "@/lib/capabilities";
import { BY_APP } from "@/lib/provenance";
import { adminClient } from "@/lib/server/admin";
import { afterResponse } from "@/lib/server/after-response";
import { HttpError, requireUser } from "@/lib/server/auth";
import { refreshBarcode, resolveBarcode } from "@/lib/server/barcode";
import { clientIp } from "@/lib/server/catalog";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { readScannedReports } from "@/lib/server/recall-alerts";
import { runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];
export const maxDuration = 15;

const WINDOW_SECONDS = 60;
const Body = z.object({
  gtin: z.string().min(6).max(32),
  hint: z.object({ brand: z.string().max(120).optional(), name: z.string().max(120).optional() }).optional(),
});

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    if (!readAppCapabilities(process.env).scan) throw new HttpError(404, "not_found", "That is not available.");
    await enforceRateLimit(`barcode:ip:${clientIp(req)}`, 600, WINDOW_SECONDS);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`barcode:${userId}`, 120, WINDOW_SECONDS);
    const body = await readJson(req, Body, 8 * 1024);
    const onOutbound = async (): Promise<void> => {
      await enforceRateLimit(`barcode:out:${userId}`, 20, WINDOW_SECONDS);
    };
    const gtin14 = normalizeGtin(body.gtin), reports = gtin14 ? readScannedReports(client, gtin14) : [];
    const answer = await resolveBarcode(client, adminClient(), userId, body, {
      onOutbound,
      scheduleRefresh: (g) => after(() => refreshBarcode(adminClient(), userId, g, { onOutbound })),
    });
    const matches = answer.status === "resolved" ? [answer.match]
      : answer.status === "ambiguous" ? answer.matches : [];
    if (matches.length > 0) afterResponse(async () => {
      try {
        const { ensureCatalogRevisionFacets } = await import("@/lib/foods/facet-warm");
        await ensureCatalogRevisionFacets(matches.map((m) => m.revisionId), { userId });
      } catch (error) { console.error("barcode facet warm failed", { error }); }
    });
    const recalls = await reports;
    return Response.json({ ...answer, ...(recalls.length ? { recalls } : {}), provenance: BY_APP });
  }, { retryAfter: WINDOW_SECONDS });
}
