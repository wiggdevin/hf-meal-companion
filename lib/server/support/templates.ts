import "server-only";
import type { AnswerableCategory, CaseTemplates } from "@/lib/server/support/restricted";

/**
 * The texts that may answer a support case. They are the same for everybody: no name, no detail of the message, no
 * medical advice and no promise about money. A template is a draft until its reference is in SUPPORT_REPLY_TEMPLATES, so an
 * approval covers exactly one text. To change a text, add the next version. A test holds the hash of each one.
 */
export type ReplyTemplate = { category: AnswerableCategory; subject: string; text: string };

const letter = (...paragraphs: string[]): string => `${[
  "Hello,", "Thank you for your message to JADOS.", ...paragraphs,
  "If this does not answer your question, please write to us again with Send feedback in Settings, under Data & account.",
  "This is a standard answer. You get it because you wrote to us from the app.",
].join("\n\n")}\n`;

export const REPLY_TEMPLATES: Readonly<Record<string, ReplyTemplate>> = {
  "account_access_sign_in.v1": { category: "account_access", subject: "Signing in to JADOS", text: letter(
    "To sign in, open JADOS, enter the email address of your account and choose \"Send me a sign-in link\". Then open the link in the newest email from us. If the email shows a code, you can type that in instead.",
    "If no email comes, look in your spam folder and check the address for typing mistakes. If you first signed in with Google, choose \"Continue with Google\".",
    "Please never send us your password or a code.") },
  "billing_overview.v1": { category: "billing", subject: "Your JADOS billing", text: letter(
    "If you have a membership, you find it in Settings, under Membership. \"Manage billing\" opens the page of our payment provider, where you can see your receipts and change your card.",
    "A change there can take a few minutes to show in JADOS.",
    "Please never send us card numbers.") },
  "cancellation_how_to.v1": { category: "cancellation", subject: "Cancelling your JADOS membership", text: letter(
    "To cancel, open Settings, go to Membership and choose \"Manage billing\". You cancel on the page of our payment provider.",
    "Settings then shows until when you keep your membership. Cancelling does not delete your account or your data.",
    "This message did not cancel anything by itself.") },
  "technical_first_steps.v1": { category: "technical", subject: "Help with a problem in JADOS", text: letter(
    "These steps solve many problems: check that you are online, close JADOS completely, and open it again. If you use it in a browser, reload the page and install any update of the browser.",
    "If the problem is still there, please write to us again and tell us which page you were on, what you tapped and what you saw, and which phone or browser you use.") },
};

/** The template behind a reference, only when the owner has approved it. */
export function approvedTemplate(ref: string, env: Readonly<Record<string, string | undefined>> = process.env): ReplyTemplate | null {
  const approved = (env.SUPPORT_REPLY_TEMPLATES ?? "").split(",").map((name) => name.trim());
  return approved.includes(ref) && Object.hasOwn(REPLY_TEMPLATES, ref) ? REPLY_TEMPLATES[ref]! : null;
}

/** The approved references for each category. Empty until the owner has approved one. */
export function approvedTemplates(env: Readonly<Record<string, string | undefined>> = process.env): CaseTemplates {
  const byCategory: Partial<Record<AnswerableCategory, string[]>> = {};
  for (const ref of Object.keys(REPLY_TEMPLATES)) {
    const template = approvedTemplate(ref, env);
    if (template) (byCategory[template.category] ??= []).push(ref);
  }
  return byCategory;
}
