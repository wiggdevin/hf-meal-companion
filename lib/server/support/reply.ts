import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import type { EmailSender, SendOutcome } from "@/lib/server/delivery/resend";
import { isSuppressed } from "@/lib/server/delivery/suppression";
import { approvedTemplate, type ReplyTemplate } from "@/lib/server/support/templates";

/**
 * Answers one support case with one approved template. The caller names the case, the revision that was approved, the
 * template and the hash of its text, never a recipient or a word of the text, and learns neither. The database keeps one row for each reply
 * (`support_claim_reply`), so a repeated or overlapping request never starts a second email.
 */

export const OPERATION_KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
/** Strict: a request with any other field, such as an address, is refused as a whole. */
export const replyRequestSchema = z.strictObject({
  version: z.literal(1),
  revision: z.int().min(1).max(1_000_000_000),
  templateRef: z.string().min(1).max(64),
  /** The hash of the text that was approved, from the list of templates. */
  templateHash: z.string().regex(/^[0-9a-f]{64}$/),
  operationKey: z.string().regex(OPERATION_KEY),
});
export type ReplyRequest = z.infer<typeof replyRequestSchema>;

/**
 * sending: not finished, or not known yet. The same request may be sent again. sent: the email provider took it.
 * suppressed, failed: no email went out. unknown: one may have. After all three nothing more is sent, and a person takes over.
 */
export type ReplyState = "sending" | "sent" | "suppressed" | "failed" | "unknown";
export type ReplySummary = { replyRef: string; revision: number; templateRef: string; state: ReplyState };

type Claim = { outcome: string; reply_id: string; state: ReplyState; attempts: number; recipient: string };
type Result = { state: ReplyState; ref?: string; code?: string };

const LEASE_SECONDS = 120;
const SEND_TIMEOUT_MS = 10_000;

/** The code only: a database message can quote a row. */
const unavailable = (step: string, code = "unknown") =>
  new HttpError(503, "reply_unavailable", `support reply ${step} failed`, { cause: { code } });
const replyRef = (id: string): string => `reply_${id.replaceAll("-", "")}`;

const REFUSALS: Readonly<Record<string, () => HttpError>> = {
  case_gone: () => new HttpError(410, "case_gone", "There is no such case any more."),
  case_changed: () => new HttpError(409, "case_changed", "The case has changed since this reply was approved."),
  key_reused: () => new HttpError(409, "key_reused", "This operation key belongs to another reply."),
  not_allowed: () => new HttpError(422, "template_not_allowed", "This template may not answer this case."),
};

/** Null when the account is gone or has no confirmed address. */
async function addressOf(admin: SupabaseClient, userId: string): Promise<string | null> {
  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error && error.status !== 404) throw unavailable("address read", error.code);
  return data.user?.email_confirmed_at ? data.user.email || null : null;
}

/** Whether the case is still as the claim left it. Throws when it cannot tell, so that nothing is sent then either. */
async function stillWaiting(admin: SupabaseClient, caseId: string, revision: number, category: string): Promise<boolean> {
  const { data, error, count } = await admin.from("support_cases").select("id", { count: "exact" }).eq("id", caseId)
    .eq("status", "waiting").eq("revision", revision).eq("category", category).eq("priority", "normal");
  if (error) throw unavailable("case read", error.code);
  if (!Array.isArray(data) || count !== data.length) throw unavailable("case read", "no_count");
  return data.length > 0;
}

async function deliver(admin: SupabaseClient, sender: EmailSender, claim: Claim, template: ReplyTemplate, caseId: string, revision: number): Promise<Result> {
  const to = await addressOf(admin, claim.recipient);
  if (to === null) return { state: "failed", code: "no_address" };
  // Both are read again on every attempt, the case as the last thing before the email goes out: a person may have taken
  // it over since the claim. A change during the send itself, a few seconds at most, can no longer stop the email.
  if (await isSuppressed(admin, to)) return { state: "suppressed" };
  if (!await stillWaiting(admin, caseId, revision + 1, template.category)) return { state: "failed", code: "case_changed" };
  const outcome: SendOutcome = await sender.send(
    { deliveryId: claim.reply_id, to, subject: template.subject, text: template.text }, AbortSignal.timeout(SEND_TIMEOUT_MS));
  if (outcome.status === "accepted") return { state: "sent", ref: outcome.ref };
  return { state: outcome.status === "refused" ? "failed" : "sending", code: outcome.code };
}

/** `admin` is the service-role client: check the caller's key first. `sender` is null while email is not set up. */
export async function replyToCase(admin: SupabaseClient, sender: EmailSender | null, caseId: string, request: ReplyRequest): Promise<ReplySummary> {
  const { revision, templateRef, operationKey } = request;
  const template = approvedTemplate(templateRef);
  if (template?.hash !== request.templateHash) {
    // The email may have gone out while this text still counted. Then a repeat hears what became of it, and sends nothing.
    const earlier = await findReply(admin, caseId, operationKey);
    if (earlier && earlier.revision === revision && earlier.templateRef === templateRef) return earlier;
    if (!template) throw REFUSALS.not_allowed!();
    throw new HttpError(409, "template_changed", "The text of this template has changed since this reply was approved.");
  }
  if (!sender) throw new HttpError(503, "email_off", "Email is not set up.");

  const { data, error } = await admin.rpc("support_claim_reply", {
    p_case_id: caseId, p_revision: revision, p_category: template.category, p_template: templateRef,
    p_operation_key: operationKey, p_lease_seconds: LEASE_SECONDS,
  });
  if (error) throw unavailable("claim", error.code);
  const claim = (data as Claim[] | null)?.[0];
  if (!claim) throw unavailable("claim", "no_answer");
  const summary = (state: ReplyState): ReplySummary => ({ replyRef: replyRef(claim.reply_id), revision, templateRef, state });
  if (claim.outcome === "held") return summary(claim.state);
  if (claim.outcome !== "claimed") throw REFUSALS[claim.outcome]?.() ?? unavailable("claim", "unexpected_answer");

  let result: Result;
  try {
    result = await deliver(admin, sender, claim, template, caseId, revision);
  } catch (e) {
    // Our own messages only: any other one could quote the address.
    console.error("support reply could not be checked", { error: e instanceof HttpError ? e.message : "unknown" });
    result = { state: "sending", code: "not_checked" };
  }
  if (result.code) console.error("support reply not sent", { templateRef, attempts: claim.attempts, code: result.code });
  const settled = await admin.rpc("support_settle_reply", {
    p_reply_id: claim.reply_id, p_attempts: claim.attempts, p_state: result.state,
    p_provider_ref: result.ref ?? null, p_error_code: result.code ?? null,
  });
  // The email may be out. The same request finds the row again, and the provider knows the id.
  if (settled.error) throw unavailable("write", settled.error.code);
  if (settled.data) return summary(settled.data as ReplyState);
  // The account was deleted in the meantime, and the reply with it. The rule of support_settle_reply holds here too: an
  // earlier attempt may have sent the email.
  const ended = result.state === "failed" || result.state === "suppressed";
  return summary(ended && claim.attempts > 1 ? "unknown" : result.state);
}

/** What became of a reply, or null when there is none with this key for the case. Sends and changes nothing. */
export async function findReply(admin: SupabaseClient, caseId: string, operationKey: string): Promise<ReplySummary | null> {
  const { data, error, count } = await admin.from("support_replies").select("id, case_revision, template, state", { count: "exact" })
    .eq("case_id", caseId).eq("operation_key", operationKey);
  if (error) throw unavailable("read", error.code);
  // "None" is believed only with the database's own count, because the client reports an empty 404 the same way.
  if (!Array.isArray(data) || count !== data.length) throw unavailable("read", "no_count");
  const row = data[0] as { id: string; case_revision: number; template: string; state: ReplyState } | undefined;
  return row ? { replyRef: replyRef(row.id), revision: row.case_revision, templateRef: row.template, state: row.state } : null;
}

/** Hands the cases to a person whose reply was never confirmed and that nobody asked about again. Returns how many. */
export async function endUnconfirmedReplies(admin: SupabaseClient): Promise<number> {
  const { data, error } = await admin.rpc("support_end_replies").abortSignal(AbortSignal.timeout(5_000));
  if (error || typeof data !== "number") throw unavailable("end", error?.code ?? "no_answer");
  return data;
}
