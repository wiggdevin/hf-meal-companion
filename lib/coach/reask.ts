// Replaces a blocked/unchecked reply with a safe food-rule re-ask naming only already-shown foods.
import { abortMessage } from "@/lib/coach/turn";
import { reasonFragment } from "@/lib/policy/reason-words";
import { normalizeFoodText } from "@/lib/coach/reply-mentions";

export type ReaskFailure = { name: string; reason: string | null; offerEats?: true };
export const REPLY_CHECK_INCOMPLETE = "reply_check_incomplete";
export const REASK_TAIL = "Ask me for something else and I’ll check it first.";
export const REASK_INCOMPLETE = "I couldn’t finish checking that answer against your food rules. Ask me again.";
export const REASK_SOMETHING_ELSE = "Suggest something else";

const MAX_NAMED = 3;
const listOf = (names: readonly string[]) => names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const addToEatsOption = (name: string) => { const opt = `Add ${name} to Eats`; return opt.length <= 40 ? opt : null; };

function sorted(failures: readonly ReaskFailure[]) {
  const seen = new Set<string>();
  const blocked: ReaskFailure[] = [];
  const unchecked: string[] = [];
  let incomplete = false;
  for (const f of failures) {
    if (f.reason === REPLY_CHECK_INCOMPLETE) { incomplete = true; continue; }
    const name = f.name.trim().replace(/\s+/g, " ").slice(0, 60);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    if (f.reason === null || f.reason === "unchecked_id") unchecked.push(name);
    else blocked.push({ name, reason: f.reason });
  }
  return { blocked, unchecked, incomplete };
}

export function reaskNextStep(
  failures: readonly ReaskFailure[], listed: { names: readonly string[]; complete: boolean },
): { foods: string[]; options: string[] } | null {
  if (!listed.complete || failures.some((f) => f.reason === REPLY_CHECK_INCOMPLETE)) return null;
  const stem = (w: string) => w.replace(/ies$/, "y").replace(/(?:es|s)$/, "");
  const wordsOf = (name: string) => new Set(normalizeFoodText(name).split(/[\s-]+/).filter(Boolean).map(stem));
  const within = (a: Set<string>, b: Set<string>) => a.size > 0 && [...a].every((w) => b.has(w));
  const known = listed.names.map(wordsOf);
  const onList = (name: string) => { const w = wordsOf(name); return known.some((l) => within(w, l) || within(l, w)); };
  const against = new Set(failures.filter((f) => !f.offerEats).map((f) => normalizeFoodText(f.name)));
  const offerable = new Set(failures.filter((f) => f.offerEats).map((f) => normalizeFoodText(f.name)));
  const foods = sorted(failures).unchecked.slice(0, MAX_NAMED)
    .filter((n) => offerable.has(normalizeFoodText(n)) && !against.has(normalizeFoodText(n)) && !onList(n) && addToEatsOption(n) !== null)
    .slice(0, 2);
  return foods.length ? { foods, options: [...foods.map((n) => addToEatsOption(n)!), REASK_SOMETHING_ELSE] } : null;
}

const blockedLine = (f: ReaskFailure) => `${f.name.charAt(0).toUpperCase()}${f.name.slice(1)} ${reasonFragment(f.reason)}`;

export function reaskMessage(failures: readonly ReaskFailure[], offerEats: readonly string[] = []): string {
  const { blocked, unchecked, incomplete } = sorted(failures);
  const parts = blocked.slice(0, MAX_NAMED).map(blockedLine);
  const shown = unchecked.slice(0, MAX_NAMED);
  if (shown.length > 0) {
    parts.push(`I couldn’t check ${listOf(shown)} against your food rules yet, so I left ${shown.length === 1 ? "it" : "them"} out.`);
    const offered = shown.filter((n) => offerEats.some((o) => o.toLowerCase() === n.toLowerCase()));
    if (offered.length > 0) {
      const subject = offered.length === 1 && shown.length === 1 ? "it" : listOf(offered);
      parts.push(`Add ${subject} to your Eats and ${offered.length === 1 ? "it gets" : "they get"} checked against your food rules.`);
    }
  }
  if (!parts.length) return incomplete ? REASK_INCOMPLETE : abortMessage("unverified_text_food");
  if (incomplete) parts.push("I couldn’t finish checking the rest of that answer either.");
  return [...parts, REASK_TAIL].join(" ");
}

export const OTHERS_NOT_DONE = "Your other changes to your log, plan, lists or profile are not done, so ask me for those again.";
/** Beside a change that is done. "Ask me again" would do it two times. */
export const REST_INCOMPLETE = "I couldn’t finish checking the rest of my answer against your food rules. Ask me for that part again.";
/** What did not pass, for logs that wait for a tap: every name, because their tap can depend on it. It offers no other food, and says what else of the message is not done. */
export function waitingLogMessage(failures: readonly ReaskFailure[], logs: number, others: boolean): string {
  const { blocked, unchecked, incomplete } = sorted(failures);
  return [...blocked.map(blockedLine),
    ...(unchecked.length ? [`I couldn’t check ${listOf(unchecked)} against your food rules.`] : []),
    ...(incomplete || (!blocked.length && !unchecked.length) ? ["I couldn’t finish checking my answer against your food rules."] : []),
    `${logs === 1 ? "The log waits" : "The logs wait"} for you, and I left out the rest of my answer.`,
    ...(others ? [OTHERS_NOT_DONE] : [])].join(" ");
}

export const isReask = (text: string): boolean =>
  text.endsWith(REASK_TAIL) || text === REASK_INCOMPLETE || text === abortMessage("unverified_text_food");

export function reaskReasonCode(reason: string | null): string {
  if (reason === null) return "unverified";
  if (reason.startsWith("rule:custom_ingredient:")) return "rule:custom_ingredient";
  return /^[a-z_]+(:[a-z_]+)?$/.test(reason) && reason.length <= 48 ? reason : "other";
}
