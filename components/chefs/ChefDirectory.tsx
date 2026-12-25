"use client";
import Link from "next/link";
import { useState } from "react";
import { ChefsPage, Choices, TextBox } from "@/components/chefs/page";
import Sheet from "@/components/Sheet";
import Button, { buttonClasses } from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import EmptyState from "@/components/ui/EmptyState";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import { askChefs, useChefs } from "@/lib/chefs/client";
import { CHECK_LABELS, dayText, groceryText, priceText, serviceText } from "@/lib/chefs/labels";
import { CHEF_STYLES, REPORT_KINDS, type ChefContact, type ChefList, type ReportKind, type ShownChef } from "@/lib/chefs/types";

const HREF: Record<ChefContact["kind"], [prefix: string, label: string]> = { web: ["", "Open the website"], email: ["mailto:", "Write an email"], phone: ["tel:", "Call"] };

function Report({ chef, onDone }: { chef: ShownChef; onDone: () => void }) {
  const [kind, setKind] = useState<ReportKind | null>(null), [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const send = async () => {
    if (!kind || busy) return; setBusy(true);
    const got = await askChefs("", { action: "report", id: chef.id, kind, detail }); setBusy(false);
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

/** The way to one chef: the contact comes only now, and only for this chef. */
function Reach({ chef, onClose, onReported }: { chef: ShownChef; onClose: () => void; onReported: () => void }) {
  const [contact, setContact] = useState<ChefContact | null>(null), [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [part, setPart] = useState<"chef" | "report" | "sent">("chef");
  const ask = async () => {
    setBusy(true); setError(null);
    const got = await askChefs<{ contact: ChefContact }>("", { action: "contact", id: chef.id }); setBusy(false);
    if (got.ok) setContact(got.value.contact); else setError(got.words);
  };
  if (part === "sent") return <Sheet title="Thank you" onClose={onReported} footer={<Button variant="primary" size="lg" block onClick={onReported}>Done</Button>}>
    <p className="m-0 text-body text-graphite">We got your report. We look at every one.</p></Sheet>;
  if (part === "report") return <Sheet title={`A problem with ${chef.name}`} onClose={onClose}><Report chef={chef} onDone={() => setPart("sent")} /></Sheet>;
  const [prefix, label] = HREF[contact?.kind ?? "web"];
  return <Sheet title={chef.name} subtitle={`${serviceText(chef.service)} · ${chef.city}, ${chef.state}`} onClose={onClose} footer={<div className="flex flex-col gap-2">
    {contact ? <a href={prefix + contact.value} target={contact.kind === "web" ? "_blank" : undefined} rel="noopener noreferrer nofollow"
      className={buttonClasses({ variant: "primary", size: "lg", block: true })}>{label}</a>
      : <Button variant="primary" size="lg" block status={busy ? "pending" : "idle"} onClick={() => { void ask(); }}>Get the contact</Button>}
    {!chef.mine && <Button variant="tertiary" block onClick={() => setPart("report")}>Report a problem</Button>}
  </div>}>
    <div className="flex flex-col gap-4">
      {contact && <p role="status" className="m-0 break-words text-title text-charcoal">{contact.value}</p>}
      {error && <Notice tone="error" title={error} />}
      <p className="m-0 whitespace-pre-line text-body text-charcoal">{chef.about}</p>
      <Notice tone="attention" title="Tell the chef about allergies yourself">We send the chef nothing about you. You agree and pay with the chef, not here.</Notice>
      <div className="flex flex-col gap-1"><h3 className="m-0 text-body font-semibold text-charcoal">What we checked</h3>
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-caption text-graphite">{chef.checks.map((c) =>
          <li key={c.kind} className="flex justify-between gap-3"><span>{CHECK_LABELS[c.kind]}</span><span>{dayText(c.checkedOn)}</span></li>)}</ul>
        <p className="m-0 text-caption text-muted">On these days it was in order. That is no promise about a meal.</p></div>
    </div>
  </Sheet>;
}

export default function ChefDirectory() {
  const page = useChefs<ChefList>("");
  const [open, setOpen] = useState<ShownChef | null>(null);
  return <ChefsPage title="Chefs" back={{ href: "/shop", label: "Shop" }} {...page}>
    {page.data?.chefs.length === 0 && <EmptyState title="No chefs yet" body="We check every chef before you see them here." />}
    {page.data?.chefs.map((chef) => <CardFrame key={chef.id} as="article" size="lg" tone={chef.featured ? "ink" : "ivory"} title={chef.name}
      meta={`${serviceText(chef.service)} · ${chef.city}, ${chef.state}`}
      aside={chef.featured && <Tag tone="olive" size="md">{chef.featured.as === "paid" ? "Sponsored" : "Our pick"}</Tag>}>
      <p className="m-0 text-body text-charcoal">{chef.featured?.why ?? chef.styles.map((s) => CHEF_STYLES[s]).join(" · ")}</p>
      <p className="numeral m-0 text-numeral-md text-charcoal">{priceText(chef)}</p>
      <p className="m-0 text-caption text-muted">{groceryText(chef.service)}</p>
      <Button variant="primary" size="lg" block aria-label={`See ${chef.name}`} onClick={() => setOpen(chef)}>See this chef</Button>
    </CardFrame>)}
    {page.data && <nav aria-label="For chefs" className="flex flex-col items-center">
      <Link href="/chefs/apply" className={buttonClasses({ variant: "tertiary" })}>{page.data.applied ? "Your chef listing" : "Do you cook? Become a chef partner"}</Link>
      {page.data.reviewer && <Link href="/chefs/review" className={buttonClasses({ variant: "tertiary" })}>Check chefs</Link>}
    </nav>}
    {open && <Reach chef={open} onClose={() => setOpen(null)} onReported={() => { setOpen(null); page.retry(); }} />}
  </ChefsPage>;
}
