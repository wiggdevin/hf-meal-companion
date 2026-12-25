/** The application as the phone fills it in: which step comes next, and what the typed text means. No React here. */
import type { ChefContact, ChefDraft, ChefPaper, ChefService, ChefStyle, PaperKind } from "./types";
import { PAPERS, papersFor } from "./types";

export type ChefStep = "service" | "basics" | "food" | "contact" | "person" | PaperKind | "send";
export type ChefForm = { service?: ChefService; styles: ChefStyle[]; text: Record<string, string> };
export const FIELDS: Record<Exclude<ChefStep, PaperKind | "service" | "send">, string[]> = {
  basics: ["name", "city", "state", "weekFrom", "weekTo"], food: ["about"], contact: ["contact"], person: ["legalName", "phone"],
};
export const paperField = (kind: PaperKind, field: keyof Omit<ChefPaper, "kind">) => `${kind}.${field}`;
export const stepsFor = (service: ChefService | undefined): ChefStep[] =>
  ["service", "basics", "food", "contact", "person", ...(service ? papersFor(service) : []), "send"];

export function formOf(draft: ChefDraft | null): ChefForm {
  if (!draft) return { styles: [], text: {} };
  const { listing: { service, styles, contact, ...listing }, details, papers } = draft;
  const text: Record<string, string> = {};
  for (const [key, value] of Object.entries({ ...listing, ...details })) text[key] = String(value);
  if (contact) { text.contact = contact.value; text.contactKind = contact.kind; }
  for (const { kind, ...paper } of papers) {
    for (const [key, value] of Object.entries(paper)) text[`${kind}.${key}`] = value;
  }
  return { service, styles: styles ?? [], text };
}

/** Typed or pasted text without the characters the server refuses: a tab becomes a space, invisible ones go. New lines and
 *  the joiner (200d) that builds the cook emoji stay. */
export const cleanText = (text: string) => text.replace(/\t/g, " ").replace(/(?![\u200d\n])[\p{C}\p{Zl}\p{Zp}]/gu, "").trim();
/** Only what is filled in: an empty field is left out, and a paper counts with all three parts. */
export function draftOf({ service, styles, text }: ChefForm): ChefDraft {
  const said = (key: string) => cleanText(text[key] ?? "") || undefined;
  const dollars = (key: string) => (said(key) === undefined ? undefined : Number(said(key)));
  const contact = said("contact"), paper = (kind: PaperKind): ChefPaper[] => {
    const [issuer, reference, expiresOn] = [said(`${kind}.issuer`), said(`${kind}.reference`), said(`${kind}.expiresOn`)];
    return issuer && reference && expiresOn ? [{ kind, issuer, reference, expiresOn }] : [];
  };
  return {
    listing: { service, name: said("name"), city: said("city"), state: said("state"), about: said("about"),
      weekFrom: dollars("weekFrom"), weekTo: dollars("weekTo"), styles: styles.length > 0 ? styles : undefined,
      contact: contact ? { kind: (text.contactKind ?? "web") as ChefContact["kind"], value: contact } : undefined },
    details: { legalName: said("legalName"), phone: said("phone") },
    papers: (service ? papersFor(service) : PAPERS).flatMap(paper),
  };
}

const isPaper = (step: ChefStep): step is PaperKind => (PAPERS as readonly string[]).includes(step);
export function stepDone(step: ChefStep, form: ChefForm): boolean {
  if (step === "send") return false;
  if (step === "service") return form.service !== undefined;
  const fields = isPaper(step) ? (["issuer", "reference", "expiresOn"] as const).map((f) => paperField(step, f)) : FIELDS[step];
  return fields.every((f) => cleanText(form.text[f] ?? "") !== "") && (step !== "food" || form.styles.length > 0);
}
/** The next step that still needs something. With every step done that is the last one, so an edit takes two taps. */
export function nextStep(form: ChefForm, after?: ChefStep): ChefStep {
  const steps = stepsFor(form.service);
  return steps.slice(after ? steps.indexOf(after) + 1 : 0).find((s) => !stepDone(s, form)) ?? "send";
}
