import "server-only";
import { createHash } from "node:crypto";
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

type Env = Readonly<Record<string, string | undefined>>;
/** What the person who approves a reply gets to see: the exact words, and the hash that a reply has to name. */
export type TemplateText = ReplyTemplate & { ref: string; revision: number; hash: string };

const nameOf = (ref: string): string => ref.slice(0, ref.lastIndexOf(".v"));
const revisionOf = (ref: string): number => Number(ref.slice(ref.lastIndexOf(".v") + 2));
/** Covers everything that the person who wrote to us will read. */
export const templateHash = ({ category, subject, text }: ReplyTemplate): string =>
  createHash("sha256").update(JSON.stringify([category, subject, text])).digest("hex");

/** The templates that the owner has approved, with their texts. Of two approved revisions only the newest counts. */
export function approvedTexts(env: Env = process.env, templates: Readonly<Record<string, ReplyTemplate>> = REPLY_TEMPLATES): TemplateText[] {
  const approved = (env.SUPPORT_REPLY_TEMPLATES ?? "").split(",").map((name) => name.trim());
  const refs = Object.keys(templates).filter((ref) => approved.includes(ref));
  return refs.filter((ref) => !refs.some((other) => nameOf(other) === nameOf(ref) && revisionOf(other) > revisionOf(ref)))
    .map((ref) => {
      const { category, subject, text } = templates[ref]!;
      return { ref, revision: revisionOf(ref), category, subject, text, hash: templateHash({ category, subject, text }) };
    });
}

/** The text behind a reference, only while it is approved and the newest one. */
export const approvedTemplate = (ref: string, env: Env = process.env): TemplateText | null =>
  approvedTexts(env).find((template) => template.ref === ref) ?? null;

/** The approved references for each category. Empty until the owner has approved one. */
export function approvedTemplates(env: Env = process.env): CaseTemplates {
  const byCategory: Partial<Record<AnswerableCategory, string[]>> = {};
  for (const { category, ref } of approvedTexts(env)) (byCategory[category] ??= []).push(ref);
  return byCategory;
}
