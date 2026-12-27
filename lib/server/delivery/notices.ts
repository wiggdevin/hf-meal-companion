import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { acceptsProviderMode, membershipEnabled, type BillingEnv } from "@/lib/billing/config";
import { HttpError } from "@/lib/server/auth";
import { retryDelayMs } from "@/lib/server/billing/drain-events";
import type { EmailSender } from "@/lib/server/delivery/resend";
import { isSuppressed } from "@/lib/server/delivery/suppression";

/**
 * Membership emails: a payment failed, the membership will not renew, or it ended. The database decides what is
 * due (`membership_claim_notice`) and keeps one row per notice, so runs may repeat and overlap. These three are
 * the only emails this path can send, and an address on the suppression list gets none of them.
 */

export type NoticeTemplate = "payment_failed" | "cancel_scheduled" | "membership_ended";
export type NoticeReport = { sent: number; suppressed: number; failed: number; retried: number; incomplete?: true };
export type NoticeEnv = BillingEnv & { VERCEL_PROJECT_PRODUCTION_URL?: string; PORT?: string };

type Notice = { delivery_id: string; user_id: string; template: NoticeTemplate; until_at: string; attempts: number };
type Result = { state: "sent"; ref: string } | { state: "suppressed" } | { state: "failed" | "retry"; code: string };

const LEASE_SECONDS = 120;
const SEND_TIMEOUT_MS = 10_000;

const failed = (step: string, code = "unknown") => new HttpError(500, "internal", `membership notice ${step} failed`, { cause: { code } });

const dayOf = (iso: string): string =>
  new Date(iso).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });

/** Where people manage their membership. From the server's settings, never from a request. */
function settingsUrl(env: NoticeEnv): string {
  if (env.VERCEL_ENV !== "production") return `http://localhost:${env.PORT || 3000}/settings`;
  const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim() ?? "";
  if (!/^[a-z0-9.-]+$/i.test(host)) throw failed("setup", "origin_missing");
  return `https://${host}/settings`;
}

/** Depends only on its arguments: a repeated send must have exactly the same text. */
export function noticeEmail(template: NoticeTemplate, untilAt: string, link: string): { subject: string; text: string } {
  const day = dayOf(untilAt);
  const [subject, ...lines] = {
    payment_failed: ["Your JADOS payment did not go through",
      "The latest payment for your JADOS membership did not go through.",
      `Your membership features stay on until ${day}. To keep them after that, update your payment details in Settings:`],
    cancel_scheduled: ["Your JADOS membership will not renew",
      "Your JADOS membership is cancelled and will not renew.",
      `Your membership features stay on until ${day}. You can see your membership in Settings:`],
    membership_ended: ["Your JADOS membership has ended",
      `Your JADOS membership ended on ${day}.`,
      "Your account and your data are still there, and you can keep using everything that is free. You can see your membership in Settings:"],
  }[template];
  return { subject, text: `${[...lines, link].join("\n\n")}\n\nDates are in UTC. You get this email because it is about your membership.\n` };
}

/** Null when the account is gone or has no confirmed address. */
async function addressOf(admin: SupabaseClient, userId: string): Promise<string | null> {
  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error && error.status !== 404) throw failed("address read", error.code);
  return data.user?.email_confirmed_at ? data.user.email || null : null;
}

async function deliver(admin: SupabaseClient, sender: EmailSender, notice: Notice, link: string): Promise<Result> {
  const to = await addressOf(admin, notice.user_id);
  if (to === null) return { state: "failed", code: "no_address" };
  // Read again on every attempt, as the last thing before the email goes out.
  if (await isSuppressed(admin, to)) return { state: "suppressed" };
  const outcome = await sender.send(
    { deliveryId: notice.delivery_id, to, ...noticeEmail(notice.template, notice.until_at, link) }, AbortSignal.timeout(SEND_TIMEOUT_MS));
  if (outcome.status === "accepted") return { state: "sent", ref: outcome.ref };
  return { state: outcome.status === "refused" ? "failed" : "retry", code: outcome.code };
}

/** Writes only while the notice is still ours: a report from the provider or a later attempt may have come first. */
async function settle(admin: SupabaseClient, notice: Notice, result: Result, now: number): Promise<void> {
  const values = result.state === "retry"
    ? { error_code: result.code, lease_until: new Date(now + retryDelayMs(notice.attempts)).toISOString() }
    : { state: result.state, error_code: "code" in result ? result.code : null, ...("ref" in result ? { provider_ref: result.ref } : {}) };
  const { error } = await admin.from("email_deliveries").update({ ...values, updated_at: new Date(now).toISOString() })
    .eq("id", notice.delivery_id).eq("attempts", notice.attempts).eq("state", "sending");
  if (error) throw failed("write", error.code);
}

/**
 * Sends the notices that are due until none is left or `deadline` (epoch ms) has passed. One that fails waits for
 * its next attempt and does not stop the others. With membership off nothing is read or sent.
 */
export async function sendDueNotices(deps: {
  admin: SupabaseClient; sender: EmailSender; deadline: number; now?: () => number; env?: NoticeEnv;
}): Promise<NoticeReport> {
  const { admin, sender, deadline, now = Date.now, env = process.env as NoticeEnv } = deps;
  const report: NoticeReport = { sent: 0, suppressed: 0, failed: 0, retried: 0 };
  if (!membershipEnabled(env)) return report;
  const link = settingsUrl(env);
  while (now() < deadline) {
    const { data, error } = await admin.rpc("membership_claim_notice", {
      p_mode: acceptsProviderMode(true, env) ? "live" : "test", p_lease_seconds: LEASE_SECONDS,
    });
    if (error) throw failed("claim", error.code);
    const [notice] = (data ?? []) as Notice[];
    if (!notice) return report;
    let result: Result;
    try {
      result = await deliver(admin, sender, notice, link);
    } catch (e) {
      // Our own messages only: any other one could quote the address.
      console.error("membership notice could not be checked", { error: e instanceof HttpError ? e.message : "unknown" });
      result = { state: "retry", code: "not_checked" };
    }
    if ("code" in result) {
      console.error("membership notice not sent", { template: notice.template, attempts: notice.attempts, code: result.code });
    }
    await settle(admin, notice, result, now());
    report[result.state === "retry" ? "retried" : result.state] += 1;
  }
  return { ...report, incomplete: true };
}
