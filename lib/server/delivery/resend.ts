import "server-only";
import { isPlainAddress } from "@/lib/server/delivery/suppression";

/** The email provider. Holds and returns codes only: its own error texts can quote an address. */

export type Email = {
  /** The id of the `email_deliveries` row. Also the idempotency key, so a repeat within 24 hours sends nothing new. */
  deliveryId: string;
  to: string;
  subject: string;
  text: string;
};
export type SendOutcome =
  | { status: "accepted"; ref: string }
  /** The provider will never take this email. */
  | { status: "refused"; code: string }
  /** Not sent, or not known whether it was. Safe to send again with the same `deliveryId`. */
  | { status: "retry"; code: string };
export interface EmailSender {
  send(email: Email, signal: AbortSignal): Promise<SendOutcome>;
}

/** The tags that mark an email as ours when the provider reports on it. */
export const APP_TAG = { name: "app", value: "membership" } as const;
export const DELIVERY_TAG = "delivery";

const ENDPOINT = "https://api.resend.com/emails";
const REF = /^[A-Za-z0-9_-]{1,200}$/;
const oneLine = (value: string): boolean => value !== "" && !/[\r\n\0]/.test(value);

const field = (body: unknown, name: string): string | null => {
  const value = typeof body === "object" && body !== null ? (body as Record<string, unknown>)[name] : null;
  return typeof value === "string" ? value : null;
};

function outcomeOf(status: number, body: unknown): SendOutcome {
  if (status >= 200 && status < 300) {
    const ref = field(body, "id");
    return ref !== null && REF.test(ref) ? { status: "accepted", ref } : { status: "retry", code: "resend_unreadable_answer" };
  }
  const name = (field(body, "name") ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 60);
  const code = ["resend", status, name].filter(Boolean).join("_");
  // Only 422 speaks about the email itself. A 400 or 403 can also mean a wrong key or sender domain, which gets repaired.
  return { status: status === 422 ? "refused" : "retry", code };
}

export function createResendSender(options: { apiKey: string; from: string; replyTo?: string; fetch?: typeof fetch }): EmailSender {
  const { apiKey, from, replyTo, fetch: call = fetch } = options;
  return {
    async send({ deliveryId, to, subject, text }, signal) {
      if (!isPlainAddress(to)) return { status: "refused", code: "invalid_recipient" };
      if (!oneLine(subject)) return { status: "refused", code: "invalid_subject" };
      try {
        const res = await call(ENDPOINT, {
          method: "POST", redirect: "error", signal,
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", "idempotency-key": deliveryId },
          body: JSON.stringify({ from, to: [to], subject, text, ...(replyTo ? { reply_to: replyTo } : {}),
            tags: [APP_TAG, { name: DELIVERY_TAG, value: deliveryId }] }),
        });
        return outcomeOf(res.status, await res.json().catch(() => null));
      } catch {
        return { status: "retry", code: signal.aborted ? "resend_timeout" : "resend_network" };
      }
    },
  };
}

export type EmailEnv = { RESEND_API_KEY?: string; MEMBERSHIP_EMAIL_FROM?: string; MEMBERSHIP_EMAIL_REPLY_TO?: string };

/** The sender from the server's settings, or null while email is not set up. Makes no call. Throws on a half or malformed setup. */
export function resendSender(env: EmailEnv = process.env as EmailEnv): EmailSender | null {
  const [apiKey, from, replyTo] = [env.RESEND_API_KEY, env.MEMBERSHIP_EMAIL_FROM, env.MEMBERSHIP_EMAIL_REPLY_TO].map((v) => v?.trim() ?? "");
  if (apiKey === "" && from === "") return null;
  if (!/^re_[\x21-\x7e]+$/.test(apiKey)) throw new Error("RESEND_API_KEY is missing or malformed");
  if (!oneLine(from) || !from.includes("@")) throw new Error("MEMBERSHIP_EMAIL_FROM is missing or malformed");
  if (replyTo !== "" && !isPlainAddress(replyTo)) throw new Error("MEMBERSHIP_EMAIL_REPLY_TO is malformed");
  return createResendSender({ apiKey, from, ...(replyTo ? { replyTo } : {}) });
}
