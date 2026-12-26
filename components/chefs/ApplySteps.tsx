"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Choices, TextBox } from "@/components/chefs/page";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import { draftOf, formOf, nextStep, paperField, stepDone, stepsFor, withStep, type ChefForm, type ChefStep } from "@/lib/chefs/form";
import { COOKS_AT } from "@/lib/chefs/labels";
import { CHEF_TERMS, termsFor } from "@/lib/chefs/terms";
import { CHEF_STYLES, type ChefContact, type ChefService, type ChefStyle, type MyChef, type PaperKind } from "@/lib/chefs/types";
import { draftProblem, paperProblem } from "@/lib/chefs/words";

type Words = { title: string; hint?: string };
const TITLES: Record<ChefStep, Words> = {
  service: { title: "Where do you cook?" },
  basics: { title: "Your name and price", hint: "People see this first." },
  food: { title: "Your food", hint: "Say what you cook. Leave out promises about allergies or health." },
  contact: { title: "How do people reach you?", hint: "Only a person who asks for it sees it." },
  person: { title: "Who are you?", hint: "Only for our checks. Nobody else sees this." },
  food_safety: { title: "Food safety certificate", hint: "The manager kind, such as ServSafe Manager. A food handler card is not enough." },
  kitchen: { title: "Kitchen permit", hint: "The health permit for the licensed kitchen you cook in. It must name you or your business. A home kitchen can't be listed." },
  insurance: { title: "Liability insurance", hint: "At least $1 million for each claim, and it must cover the food you make." },
  send: { title: "Ready to send" },
};
const SERVICES: Record<ChefService, Words> = {
  home: { title: COOKS_AT.home, hint: "You use their kitchen and tools. They buy the groceries." },
  delivery: { title: COOKS_AT.delivery, hint: "You deliver the meals. Groceries are in your price." },
};
const CONTACTS: Record<ChefContact["kind"], string> = { web: "Website", email: "Email", phone: "Phone" };
const CONTACT_FIELDS: Record<ChefContact["kind"], { label: string; type: string }> = {
  web: { label: "Web address", type: "url" }, email: { label: "Email address", type: "email" }, phone: { label: "Phone number", type: "tel" },
};
const ISSUERS: Record<PaperKind, [issuer: string, reference: string]> = {
  food_safety: ["Who gave it to you", "Certificate number"], kitchen: ["Which health department", "Permit number"],
  insurance: ["Insurance company", "Policy number"],
};
const today = () => new Date().toISOString().slice(0, 10);

/** One question at a time. Each answer is saved before the next question, so a chef can stop and come back. */
export default function ApplySteps({ chef, start, send, onLeave }: {
  chef: MyChef | null; start?: ChefStep; send: (body: object) => Promise<string | null>; onLeave: () => void;
}) {
  const [form, setForm] = useState<ChefForm>(() => formOf(chef));
  const [step, setStep] = useState<ChefStep>(() => start ?? nextStep(form));
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null), shown = useRef(start ? null : step);
  useEffect(() => { if (shown.current !== step) { shown.current = step; heading.current?.focus(); } }, [step]);

  const steps = stepsFor(form.service), at = steps.indexOf(step), rev = chef?.rev ?? 0;
  const go = (next: ChefStep) => { setError(null); setStep(next); };
  const type = (key: string, value: string) => { setError(null); setForm((f) => ({ ...f, text: { ...f.text, [key]: value } })); };
  const save = async (next: ChefForm) => {
    const saved = withStep(formOf(chef), step, next), draft = draftOf(saved), paper = draft.papers.find((p) => p.kind === step);
    const wrong = draftProblem(draft, today()) ?? (paper ? paperProblem(paper, today()) : null);
    if (wrong) return setError(wrong);
    setBusy(true); const said = await send({ action: "save", rev, ...draft }); setBusy(false);
    if (said) return setError(said);
    setForm((f) => ({ ...f, service: saved.service })); // where a chef cooks counts once it is saved, not before
    go(nextStep(saved, step, { ...next, service: saved.service }));
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (busy) return;
    if (step !== "send") return save(form);
    const draft = draftOf(form), wrong = draftProblem(draft, today(), true); if (wrong) return setError(wrong);
    setBusy(true); const said = await send({ action: "send", rev, ...draft, terms: CHEF_TERMS }); setBusy(false);
    if (said) setError(said); else onLeave();
  };
  const field = (key: string, label: string, more: Omit<Parameters<typeof Field>[0], "id" | "label"> & { clean?: (v: string) => string } = {}) => {
    const { clean, ...rest } = more;
    return <Field id={`chef-${key}`} label={label} value={form.text[key] ?? ""} maxLength={120} autoComplete="off"
      onChange={(e) => type(key, clean ? clean(e.target.value) : e.target.value)} {...rest} />;
  };
  const digits = (v: string) => v.replace(/\D/g, "").slice(0, 5);
  const contact = (form.text.contactKind ?? "web") as ChefContact["kind"];
  const pick = (style: ChefStyle) => setForm((f) => ({ ...f,
    styles: f.styles.includes(style) ? f.styles.filter((s) => s !== style) : [...f.styles, style].slice(-3) }));

  return <CardFrame as="section" size="lg" aria-labelledby="chef-step"><form noValidate className="flex flex-col gap-4" onSubmit={(e) => { void submit(e); }}>
    <div className="flex flex-col gap-1">
      <p className="m-0 text-caption text-muted">{step === "service" ? "Takes about five minutes" : `Step ${at + 1} of ${steps.length}`}</p>
      <h2 id="chef-step" ref={heading} tabIndex={-1} className="m-0 font-display text-title text-charcoal outline-none">{TITLES[step].title}</h2>
      {TITLES[step].hint && <p className="m-0 text-caption text-graphite">{TITLES[step].hint}</p>}
    </div>
    {step === "service" && (Object.keys(SERVICES) as ChefService[]).map((service) =>
      <CardFrame key={service} level="inset" size="sm" title={<span id={`chef-${service}`}>{SERVICES[service].title}</span>} titleAs="h3"
        aria-labelledby={`chef-${service} chef-${service}-hint`} onClick={() => { if (!busy) void save({ ...form, service }); }}>
        <p id={`chef-${service}-hint`} className="m-0 text-caption text-graphite">{SERVICES[service].hint}</p></CardFrame>)}
    {step === "basics" && <>
      {field("name", "Your name or business", { maxLength: 60, autoComplete: "organization" })}
      <div className="flex gap-3">
        {field("city", "City", { maxLength: 60, className: "flex-1", autoComplete: "address-level2" })}
        {field("state", "State", { className: "w-20", placeholder: "CA", autoCapitalize: "characters",
          clean: (v) => v.replace(/[^a-z]/gi, "").slice(0, 2).toUpperCase() })}
      </div>
      <div className="flex gap-3">
        {field("weekFrom", "A week, from ($)", { inputMode: "numeric", className: "flex-1", placeholder: "300", clean: digits })}
        {field("weekTo", "A week, to ($)", { inputMode: "numeric", className: "flex-1", placeholder: "500", clean: digits })}
      </div>
    </>}
    {step === "food" && <>
      <TextBox label="In your own words" value={form.text.about ?? ""} rows={5} max={600} onChange={(v) => type("about", v)} />
      <Choices label="Up to three that fit" of={CHEF_STYLES} selected={(s) => form.styles.includes(s)} onPick={pick} />
    </>}
    {step === "contact" && <>
      <Choices label="They use your" of={CONTACTS} selected={(k) => contact === k} onPick={(k) => type("contactKind", k)} />
      {field("contact", CONTACT_FIELDS[contact].label, { type: CONTACT_FIELDS[contact].type, maxLength: 200, placeholder: contact === "web" ? "https://" : undefined })}
    </>}
    {step === "person" && <>
      {field("legalName", "Your legal name, as on your ID", { maxLength: 80, autoComplete: "name" })}
      {field("phone", "Phone number we can call", { type: "tel", maxLength: 30, autoComplete: "tel" })}
    </>}
    {(step === "food_safety" || step === "kitchen" || step === "insurance") && <>
      {field(paperField(step, "issuer"), ISSUERS[step][0])}
      {field(paperField(step, "reference"), ISSUERS[step][1], { maxLength: 80 })}
      {field(paperField(step, "expiresOn"), "Ends on", { type: "date", min: today() })}
    </>}
    {step === "send" && form.service && <>
      <p className="m-0 text-body text-graphite">By sending this you agree:</p>
      <ul className="m-0 flex list-disc flex-col gap-2 pl-5 text-body text-charcoal">{termsFor(form.service).map((line) => <li key={line}>{line}</li>)}</ul>
      <p className="m-0 text-caption text-muted">
        {`Next, we check your papers, ask for ${form.service === "home" ? "an ID and a background check" : "an ID"}, and taste your food.`}</p>
    </>}
    {error && <Notice tone="error" title={error} />}
    {step !== "service" && <Button type="submit" variant="primary" size="lg" block disabled={step !== "send" && !stepDone(step, form)}
      status={busy ? "pending" : "idle"}>{step === "send" ? "Agree and send" : "Next"}</Button>}
    {(start || at > 0) && <Button variant="tertiary" block disabled={busy}
      onClick={() => (step === start || at === 0 ? onLeave() : go(start && step === "send" ? start : steps[at - 1]))}>Back</Button>}
  </form></CardFrame>;
}
