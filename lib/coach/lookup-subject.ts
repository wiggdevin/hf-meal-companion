import { classifyMedical } from "@/lib/coach/deflect";
import { asksMedicineDose, asksMedicineEmergency } from "@/lib/coach/medicine-questions";

export const MAX_SUBJECT_LENGTH = 80;
export type LookupSubjectContext = { userName?: string | null; conditions?: readonly string[]; allergens?: readonly string[] };
export type SubjectRejectionReason =
  | "empty" | "too_long" | "digits" | "medical" | "first_person" | "name" | "condition" | "allergy";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const containsWord = (haystack: string, needle: string) => {
  const word = needle.trim();
  return word.length > 0 && new RegExp(`(^|[^a-z0-9])${escape(word.toLowerCase())}([^a-z0-9]|$)`).test(haystack.toLowerCase());
};
// Only a single 8–14 digit barcode/GTIN run is allowed; any other digits are rejected.
const hasNonProductDigits = (subject: string) => {
  const runs = subject.match(/\d+/g) ?? [];
  return runs.length > 0 && !(runs.length === 1 && runs[0].length >= 8 && runs[0].length <= 14);
};
const FIRST_PERSON = /\b(i|im|ive|id|ill|me|my|mine|myself)\b/;

export function validateLookupSubject(candidate: string, ctx: LookupSubjectContext = {}): SubjectRejectionReason | null {
  const subject = String(candidate).trim();
  if (!subject) return "empty";
  if (subject.length > MAX_SUBJECT_LENGTH) return "too_long";
  if (hasNonProductDigits(subject)) return "digits";
  if (classifyMedical(subject).deflect || asksMedicineDose(subject) || asksMedicineEmergency(subject)) return "medical";
  if (FIRST_PERSON.test(subject.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " "))) return "first_person";
  if (ctx.userName && containsWord(subject, ctx.userName)) return "name";
  if ((ctx.conditions ?? []).some((t) => containsWord(subject, t))) return "condition";
  if ((ctx.allergens ?? []).some((t) => containsWord(subject, t))) return "allergy";
  return null;
}
