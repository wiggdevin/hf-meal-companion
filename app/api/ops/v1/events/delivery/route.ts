/**
 * POST /api/ops/v1/events/delivery — signed reports from the email provider: delivered, bounced, complained (256 KB
 * cap). The provider's signature is the credential; the operations keys open nothing here. Any answer but 200 makes
 * the provider send the report again.
 */
import { noStoreJson, readLimited, runNoStore } from "@/app/api/_api-route-a";
import { membershipEnabled } from "@/lib/billing/config";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { recordDeliveryEvent, signatureOk } from "@/lib/server/delivery/callbacks";
import { webhookSecrets } from "@/lib/server/delivery/resend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

const MAX_BYTES = 256 * 1024;

function parse(raw: string): unknown {
  // The parser's own error quotes the body.
  try { return JSON.parse(raw); } catch { throw new HttpError(400, "invalid_body", "The body is not JSON."); }
}

export async function POST(req: Request): Promise<Response> {
  return runNoStore(async () => {
    if (!membershipEnabled()) throw new HttpError(404, "not_found", "No such route.");
    const refused = () => new HttpError(400, "invalid_signature", "The signature does not match.");
    if (!req.headers.get("svix-signature")) throw refused();
    const secrets = webhookSecrets();
    // Text and back gives the same bytes for valid UTF-8. Any other body no longer matches its signature.
    const raw = await readLimited(req, MAX_BYTES);
    if (!signatureOk(Buffer.from(raw, "utf8"), req.headers, secrets)) throw refused();
    await recordDeliveryEvent(adminClient(), parse(raw));
    return noStoreJson({ received: true });
  });
}
