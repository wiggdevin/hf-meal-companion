import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import { APP_TAG, DELIVERY_TAG } from "@/lib/server/delivery/resend";
import { isPlainAddress, suppress, type SuppressionReason } from "@/lib/server/delivery/suppression";

/**
 * What the email provider reports about an email of ours. The signature over the raw body is the credential. An
 * event may repeat and arrive in any order: each write is safe to repeat, and a state only moves forward.
 */

const TOLERANCE_MS = 5 * 60_000;
const SECRET = /^whsec_[A-Za-z0-9+/]{32,}={0,2}$/;

export type CallbackEnv = { RESEND_WEBHOOK_SECRET?: string; RESEND_WEBHOOK_SECRET_PREVIOUS?: string };

/** The signing secrets, the old one too while it is being replaced. Throws when none is set or one is malformed. */
export function webhookSecrets(env: CallbackEnv = process.env as CallbackEnv): string[] {
  const secrets = [env.RESEND_WEBHOOK_SECRET?.trim() ?? "", env.RESEND_WEBHOOK_SECRET_PREVIOUS?.trim() ?? ""];
  if (secrets[1] === "") secrets.pop();
  if (!secrets.every((s) => SECRET.test(s))) throw new Error("RESEND_WEBHOOK_SECRET is missing or malformed");
  return secrets;
}

/** Whether one of `secrets` signed exactly these bytes within the last five minutes. */
export function signatureOk(raw: Uint8Array, headers: Headers, secrets: readonly string[], now: number = Date.now()): boolean {
  const [id, timestamp, signatures] = ["svix-id", "svix-timestamp", "svix-signature"].map((name) => headers.get(name) ?? "");
  if (!/^[A-Za-z0-9_-]{1,150}$/.test(id) || !/^\d{1,12}$/.test(timestamp) || signatures.length > 4096) return false;
  if (Math.abs(now - Number(timestamp) * 1000) > TOLERANCE_MS) return false;
  const given = signatures.split(" ").filter((s) => s.startsWith("v1,")).map((s) => Buffer.from(s.slice(3), "base64"));
  return secrets.some((secret) => {
    const expected = createHmac("sha256", Buffer.from(secret.slice("whsec_".length), "base64")).update(`${id}.${timestamp}.`).update(raw).digest();
    return given.some((g) => g.length === expected.length && timingSafeEqual(g, expected));
  });
}

const text = z.string().max(500);
const eventSchema = z.object({
  type: text,
  data: z.object({
    email_id: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/).optional().catch(undefined),
    to: z.unknown(),
    tags: z.union([z.record(text, text),
      z.array(z.object({ name: text, value: text })).transform((tags) => Object.fromEntries(tags.map((t) => [t.name, t.value])))]).nullish().catch(null),
    bounce: z.object({ type: text.nullish() }).nullish().catch(null),
  }),
});
type ProviderReport = z.infer<typeof eventSchema>;

export type CallbackOutcome = "recorded" | "ignored" | "not_ours";
type State = "delivered" | "bounced" | "complained" | "suppressed" | "failed";

/** The states a report may replace. "unknown" is among them: a late report answers what the send could not. */
const OPEN = ["sending", "sent", "unknown"];
const REPLACES: Record<State, string[]> = {
  delivered: OPEN, failed: OPEN, suppressed: OPEN, bounced: [...OPEN, "delivered"], complained: [...OPEN, "delivered", "bounced"],
};

function meaningOf({ type, data }: ProviderReport): { state: State; stop?: SuppressionReason } | null {
  switch (type) {
    case "email.delivered": return { state: "delivered" };
    case "email.failed": return { state: "failed" };
    case "email.complained": return { state: "complained", stop: "complaint" };
    // The provider has the address on its own list, after an earlier bounce or complaint.
    case "email.suppressed": return { state: "suppressed", stop: "bounce" };
    case "email.bounced":
      // Without a type it is the permanent rejection that the event stands for. A full mailbox is not one.
      return (data.bounce?.type ?? "permanent").toLowerCase() === "permanent" ? { state: "bounced", stop: "bounce" } : null;
    default: return null;
  }
}

/** Codes only: the event and the database's message can both quote the address. */
const failed = (step: string, code = "unknown") => new HttpError(500, "internal", `delivery event ${step} failed`, { cause: { code } });

/**
 * Records one verified report. Throws when it could not, so that the provider sends it again. The suppression comes
 * first and does not need the delivery: that row is gone when the account was deleted in the meantime.
 */
export async function recordDeliveryEvent(admin: SupabaseClient, payload: unknown, now: Date = new Date()): Promise<CallbackOutcome> {
  const parsed = eventSchema.safeParse(payload);
  if (!parsed.success) return "ignored";
  const { data } = parsed.data;
  const deliveryId = data.tags?.[DELIVERY_TAG];
  // The provider account can serve other products, and their addresses are none of ours.
  if (data.tags?.[APP_TAG.name] !== APP_TAG.value || !z.uuid().safeParse(deliveryId).success) return "not_ours";
  const meaning = meaningOf(parsed.data);
  if (!meaning) return "ignored";

  if (meaning.stop) {
    const to: unknown = Array.isArray(data.to) && data.to.length === 1 ? data.to[0] : data.to;
    if (typeof to !== "string" || !isPlainAddress(to)) throw failed("read", "no_single_address");
    await suppress(admin, to, meaning.stop);
  }
  const { error } = await admin.from("email_deliveries").update({
    state: meaning.state, updated_at: now.toISOString(), ...(data.email_id ? { provider_ref: data.email_id } : {}),
  }).eq("id", deliveryId!).in("state", REPLACES[meaning.state]);
  if (error) throw failed("write", error.code);
  return "recorded";
}
