"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ChefsPage, Choices, TextBox } from "@/components/chefs/page";
import Sheet from "@/components/Sheet";
import Button, { buttonClasses } from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import EmptyState from "@/components/ui/EmptyState";
import ListRow from "@/components/ui/ListRow";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import { askChefs, useChefs } from "@/lib/chefs/client";
import { cleanText } from "@/lib/chefs/form";
import { CHECK_LABELS, dayText, groceryText, priceText, serviceText } from "@/lib/chefs/labels";
import { CHEF_MOST, CHEF_PAGE, CHEF_STYLES, REPORT_KINDS, type ChefContact, type ChefList, type ReportKind, type ShownChef } from "@/lib/chefs/types";

const HREF: Record<ChefContact["kind"], [prefix: string, label: string]> = { web: ["", "Open the website"], email: ["mailto:", "Write an email"], phone: ["tel:", "Call"] };
const CA_EMPLOYER = "https://edd.ca.gov/en/payroll_taxes/household_employer/";
/** A chef on the list, or only the name of one this person asked before who is off the list now. */
type Known = ShownChef | ChefList["asked"][number];
const stylesOf = (chef: ShownChef) => chef.styles.map((s) => CHEF_STYLES[s]).join(" · ");
const Featured = ({ chef }: { chef: ShownChef }) => (chef.featured
  ? <Tag tone="olive" size="md">{chef.featured.as === "paid" ? "Sponsored" : "Our pick"}</Tag> : null);

function Report({ chef, onDone }: { chef: Known; onDone: () => void }) {
  const [kind, setKind] = useState<ReportKind | null>(null), [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const send = async () => {
    if (!kind || busy) return; setBusy(true);
    const got = await askChefs("", { action: "report", id: chef.id, kind, detail: cleanText(detail) }); setBusy(false);
    if (got.ok) onDone(); else setError(got.words);
  };
  return <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void send(); }}>
    {kind === "illness" || kind === "allergy" ? <Notice tone="attention" title="If somebody is very sick or can't breathe, call 911 first." /> : null}
    <Choices<ReportKind> label="What happened?" of={REPORT_KINDS} selected={(k) => kind === k} onPick={setKind} />
    <TextBox label="Tell us more, and when it was. Add a phone number if we may call you." value={detail} rows={4} max={1000} onChange={setDetail} />
    {error && <Notice tone="error" title={error} />}
    <Button type="submit" variant="primary" size="lg" block disabled={!kind} status={busy ? "pending" : "idle"}>Send the report</Button>
    <p className="m-0 text-caption text-muted">We read it. The chef does not see who sent it.</p>
  </form>;
}

/** The way to one chef: the contact comes only now, and only for this chef. A chef who is off the list can only be reported. */
function Reach({ chef, onClose, onReported }: { chef: Known; onClose: () => void; onReported: () => void }) {
  const [contact, setContact] = useState<ChefContact | null>(null), [error, setError] = useState<string | null>(null);
  const listed = "about" in chef ? chef : null, first = listed ? "chef" : "report";
  const [busy, setBusy] = useState(false), [part, setPart] = useState<"chef" | "report" | "sent">(first), inside = useRef<HTMLDivElement>(null);
  // The button that opened this part is gone, so the focus moves on with the person.
  useEffect(() => { if (part !== first) inside.current?.focus(); }, [part, first]);
  const ask = async () => {
    setBusy(true); setError(null);
    const got = await askChefs<{ contact: ChefContact }>("", { action: "contact", id: chef.id }); setBusy(false);
    if (got.ok) setContact(got.value.contact); else setError(got.words);
  };
  if (part === "sent") return <Sheet title="Thank you" onClose={onReported} footer={<Button variant="primary" size="lg" block onClick={onReported}>Done</Button>}>
    <div ref={inside} tabIndex={-1} role="status" className="text-body text-graphite outline-none">We got your report. We look at every one.</div></Sheet>;
  if (part === "report" || !listed) return <Sheet title={`A problem with ${chef.name}`} onClose={onClose}>
    <div ref={inside} tabIndex={-1} className="outline-none"><Report chef={chef} onDone={() => setPart("sent")} /></div></Sheet>;
  const [prefix, label] = HREF[contact?.kind ?? "web"];
  return <Sheet title={listed.name} subtitle={`${serviceText(listed.service)} · ${listed.city}, ${listed.state}`} onClose={onClose} footer={<div className="flex flex-col gap-2">
    {contact ? <a href={prefix + contact.value} target={contact.kind === "web" ? "_blank" : undefined} rel="noopener noreferrer nofollow"
      className={buttonClasses({ variant: "primary", size: "lg", block: true })}>{label}</a>
      : <Button variant="primary" size="lg" block status={busy ? "pending" : "idle"} onClick={() => { void ask(); }}>Get the contact</Button>}
    {!listed.mine && <Button variant="tertiary" block onClick={() => setPart("report")}>Report a problem</Button>}
  </div>}>
    <div className="flex flex-col gap-4">
      {contact && <p role="status" className="m-0 break-words text-title text-charcoal">{contact.value}</p>}
      {error && <Notice tone="error" title={error} />}
      {listed.featured && <div className="flex flex-col items-start gap-2"><Featured chef={listed} />
        <p className="m-0 text-body text-charcoal">{listed.featured.why}</p></div>}
      <p className="m-0 whitespace-pre-line text-body text-charcoal">{listed.about}</p>
      <p className="m-0 text-caption text-graphite">{stylesOf(listed)}</p>
      <Notice tone="attention" title="Tell the chef about allergies yourself">We send the chef nothing about you. You agree and pay with the chef, not here. Ask if sales tax is in the price.</Notice>
      {listed.service === "home" && <Notice tone="neutral" title="A cook in your home can count as your employee">Then you may owe payroll taxes and need insurance. Settle this with the chef before you agree.{
        listed.state === "CA" && <a href={CA_EMPLOYER} target="_blank" rel="noopener noreferrer" className="tap flex w-fit items-center text-link underline underline-offset-2">California&apos;s guide for households</a>}</Notice>}
      <div className="flex flex-col gap-1"><h3 className="m-0 text-body font-semibold text-charcoal">What we checked</h3>
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-caption text-graphite">{listed.checks.map((c) =>
          <li key={c.kind} className="flex justify-between gap-3"><span>{CHECK_LABELS[c.kind]}</span><span>{dayText(c.checkedOn)}</span></li>)}</ul>
        <p className="m-0 text-caption text-muted">{`On these days it was in order. That is no promise about a meal. We checked only the chef, nobody else.${listed.service === "delivery" ? " We did no background check." : ""}`}</p></div>
    </div>
  </Sheet>;
}

export default function ChefDirectory() {
  const [take, setTake] = useState(CHEF_PAGE), page = useChefs<ChefList>(`?take=${take}`);
  const [open, setOpen] = useState<Known | null>(null);
  return <ChefsPage title="Chefs" back={{ href: "/shop", label: "Shop" }} {...page}>
    {page.data?.chefs.length === 0 && <EmptyState title="No chefs yet" body="We check every chef before you see them here." />}
    {page.data?.chefs.map((chef, i) => <CardFrame key={chef.id} as="article" size="lg" tone={i === 0 && chef.featured ? "ink" : "ivory"} title={chef.name}
      meta={`${serviceText(chef.service)} · ${chef.city}, ${chef.state}`}
      aside={chef.featured && <Featured chef={chef} />}>
      <p className="m-0 text-body text-charcoal">{chef.featured?.why ?? stylesOf(chef)}</p>
      <p className="numeral m-0 text-numeral-md text-charcoal">{priceText(chef)}</p>
      <p className="m-0 text-caption text-muted">{groceryText(chef.service)}</p>
      <Button variant="secondary" block aria-label={`See this chef: ${chef.name}`} onClick={() => setOpen(chef)}>See this chef</Button>
    </CardFrame>)}
    {page.data?.more && (take < CHEF_MOST || page.loading
      ? <Button variant="secondary" block status={page.loading ? "pending" : "idle"} onClick={() => setTake(Math.min(take + CHEF_PAGE, CHEF_MOST))}>Show more chefs</Button>
      : !page.error && <p className="m-0 px-1 text-caption text-muted">{`These are the first ${CHEF_MOST} chefs.`}</p>)}
    {page.data && page.data.asked.length > 0 && <CardFrame as="section" title="Not on the list now" meta="You asked for their contact before.">
      <div className="flex flex-col">{page.data.asked.map((chef) =>
        <ListRow key={chef.id} title={chef.name} meta="Report a problem" onClick={() => setOpen(chef)} />)}</div>
    </CardFrame>}
    {page.data && <nav aria-label="For chefs" className="flex flex-col items-center">
      <Link href="/chefs/apply" className={buttonClasses({ variant: "tertiary" })}>{page.data.applied ? "Your chef listing" : "Do you cook? Become a chef partner"}</Link>
      {page.data.reviewer && <Link href="/chefs/review" className={buttonClasses({ variant: "tertiary" })}>Check chefs</Link>}
    </nav>}
    {open && <Reach chef={open} onClose={() => setOpen(null)} onReported={() => { setOpen(null); page.retry(); }} />}
  </ChefsPage>;
}
