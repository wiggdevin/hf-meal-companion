import { extractOnboardingFacts, type OnboardingBlockedReason } from "@/lib/onboarding/extract-client";
import type { FastPathFacts } from "@/lib/coach/onboarding-fast-path";
import { onboardingSafetyCheck } from "@/lib/coach/onboarding-safety";
import type { OnboardingFactKey } from "@/lib/coach/ui-blocks";
import { parseAge, parseHeight, parseWeight } from "@/lib/profile/height-parse";

type TypedAnswer =
  | { status: "ok"; facts: FastPathFacts; callsUsed: number }
  | { status: "blocked"; reason: OnboardingBlockedReason; callsUsed: number }
  | { status: "unread"; callsUsed: number };

const CONFIRMED = 1;

function contextual(text: string, asking: OnboardingFactKey | null, now: Date): FastPathFacts | null {
  if (asking === "birthYear") { const a = parseAge(text); if (a !== null) return { birthYear: now.getUTCFullYear() - a, confidence: { birthYear: CONFIRMED } }; }
  if (asking === "heightCm") { const h = parseHeight(text); if (h) return { heightCm: h.cm, confidence: { heightCm: CONFIRMED } }; }
  if (asking === "weightKg") { const w = parseWeight(text); if (w) return { weightKg: w.kg, confidence: { weightKg: CONFIRMED } }; }
  return null;
}

/** "82,5 kg" is one number, and so is "1,75" or "1,75 m" typed on its own. Any other "N,NN" stays as typed, so "5 ft 2,34" keeps the age. */
const decimalPoints = (text: string) =>
  text.replace(/^\s*[12],\d\d(?=\s*(?:m|met(?:er|re)s?)?[.!?]*\s*$)|\d,\d(?=\s*(?:(?:kgs?|kilos?|kilograms?|lbs?|pounds?|cm|m|met(?:er|re)s?)(?![a-z\d])|[.!?]*\s*$))/gi,
    (n) => n.replace(",", "."));

export function readAnswerList(text: string, now = new Date()): FastPathFacts | null {
  const pieces = text.split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean);
  if (pieces.length < 2) return null;
  const out: FastPathFacts = { confidence: {} };
  for (const piece of pieces) {
    const height = parseHeight(piece, { allowBare: false });
    if (height && out.heightCm === undefined) { out.heightCm = height.cm; out.confidence.heightCm = CONFIRMED; continue; }
    const weight = parseWeight(piece, { allowBare: false });
    if (weight && out.weightKg === undefined) { out.weightKg = weight.kg; out.confidence.weightKg = CONFIRMED; continue; }
    const age = parseAge(piece);
    if (age !== null && out.birthYear === undefined) { out.birthYear = now.getUTCFullYear() - age; out.confidence.birthYear = CONFIRMED; continue; }
    const bareWeight = /^\d{3}(?:\.\d+)?$/.test(piece) ? parseWeight(piece) : null;
    if (bareWeight && out.weightKg === undefined) { out.weightKg = bareWeight.kg; out.confidence.weightKg = CONFIRMED; }
  }
  return Object.keys(out.confidence).length > 0 ? out : null;
}

export const readAskedAnswer = (text: string, asking: OnboardingFactKey | null, now = new Date()): FastPathFacts | null =>
  (onboardingSafetyCheck(text).blocked ? null : contextual(text, asking, now));

/** Parses one typed dock answer: safety gate first, then direct unit/list parsing, then extract client. */
export async function readTypedAnswer(
  text: string, asking: OnboardingFactKey | null, opts: { callsUsed?: number; now?: Date; extract?: typeof extractOnboardingFacts } = {},
): Promise<TypedAnswer> {
  const now = opts.now ?? new Date();
  const callsUsed = opts.callsUsed ?? 0;
  const verdict = onboardingSafetyCheck(text);
  if (verdict.blocked) return { status: "blocked", reason: verdict.reason, callsUsed };
  const said = decimalPoints(text);
  const direct = contextual(said, asking, now);
  if (direct) return { status: "ok", facts: direct, callsUsed };
  const listed = readAnswerList(said, now);
  const result = await (opts.extract ?? extractOnboardingFacts)(said, { callsUsed, now });
  if (result.status === "blocked") return { status: "blocked", reason: result.blockedReason ?? "allergy_or_condition", callsUsed: result.callsUsed };
  const facts = (listed ? { ...result.facts, ...listed, confidence: { ...result.facts.confidence, ...listed.confidence } } : result.facts) as FastPathFacts;
  return Object.keys(facts).some((k) => k !== "confidence")
    ? { status: "ok", facts, callsUsed: result.callsUsed }
    : { status: "unread", callsUsed: result.callsUsed };
}
