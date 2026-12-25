"use client";
import { useEffect, useRef, useState } from "react";
import { ChefsPage, TextBox } from "@/components/chefs/page";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import EmptyState from "@/components/ui/EmptyState";
import ListRow from "@/components/ui/ListRow";
import Notice from "@/components/ui/Notice";
import Tag, { type TagTone } from "@/components/ui/Tag";
import { useChefs } from "@/lib/chefs/client";
import { CHECK_LABELS, dayText, priceText, serviceText } from "@/lib/chefs/labels";
import { checksFor, REPORT_KINDS, type CheckKind, type ReviewAction, type ReviewChef } from "@/lib/chefs/types";

/** How to check it. The answer is only as good as the source, so the source is never the chef. */
const HOW: Record<CheckKind, string> = {
  identity: "See a photo ID with this legal name and the same face. Don't keep a copy.",
  food_safety: "Look the number up with whoever gave it. ServSafe has a public search. It must be the manager kind.",
  kitchen: "Call the health department, with a number from its own site. The permit must cover this chef and be no home kitchen.",
  insurance: "Call the insurer, with a number from its own site. $1 million a claim or more, and food is covered.",
  background: "Read the report at the screening company. It counts for one year. Don't keep a copy.",
  tasting: "Taste the food. For a chef who comes home, watch them cook once.",
};
type Asked = "changes" | "decline" | "hold" | "pick" | "paid";
const ASKS: Record<Asked, { title: string; label: string; button: string }> = {
  changes: { title: "Ask for a change", label: "What should change? The chef reads this.", button: "Send to the chef" },
  decline: { title: "Decline", label: "Why? The chef reads this.", button: "Decline this chef" },
  hold: { title: "Pause", label: "Why? The chef reads this.", button: "Take off the list" },
  pick: { title: "Feature", label: "Why this chef? People read this. Name any tie to us.", button: "Put on top" },
  paid: { title: "Sponsor", label: "What do people read? It says Sponsored too.", button: "Put on top, as sponsored" },
};
const nextYear = () => { const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() + 1); return d.toISOString().slice(0, 10); };
const tagOf = (c: ReviewChef): [TagTone, string] => (c.reports.length > 0 || c.heldBy === "report" ? ["red", "Reported"]
  : c.heldBy ? ["red", "Paused"] : c.status === "submitted" ? ["yellow", "Waiting"] : c.listed ? ["sage", "Listed"] : ["neutral", "Not listed"]);

function OneChef({ chef, send, onClose }: { chef: ReviewChef; send: (body: object) => Promise<string | null>; onClose: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null), [text, setText] = useState(""), words = useRef<HTMLFormElement>(null);
  useEffect(() => { if (asked) words.current?.querySelector("textarea")?.focus(); }, [asked]);
  const { listing, details } = chef;
  const act = async (action: ReviewAction) => {
    if (busy) return; setBusy(true); const said = await send({ id: chef.id, rev: chef.rev, ...action }); setBusy(false);
    setError(said); if (!said) { setAsked(null); setText(""); }
  };
  const answer = () => {
    const said = text.trim(); if (!asked || !said) return;
    void act(asked === "pick" || asked === "paid" ? { action: "feature", as: asked, why: said.replace(/\s+/g, " ") } : { action: asked, note: said });
  };
  const button = (label: string, onClick: () => void, variant: "primary" | "secondary" | "danger" = "secondary", off = false) =>
    <Button key={label} variant={variant} size="sm" disabled={busy || off} onClick={onClick}>{label}</Button>;
  return <Sheet title={listing.name ?? "No name yet"} subtitle={listing.service && `${serviceText(listing.service)} · ${listing.city}, ${listing.state}`} onClose={onClose}>
    <div className="flex flex-col gap-4">
      {chef.mine && <Notice tone="attention" title="This is your own listing. Somebody else has to check it." />}
      {chef.reports.map((r) => <Notice key={r.at} tone="error" title={`${REPORT_KINDS[r.kind]} · ${dayText(r.at)}`}>{r.detail || "No more was said."}</Notice>)}
      <dl className="m-0 flex flex-col gap-2 text-body text-charcoal">
        {[["Legal name", details.legalName], ["Phone, for us only", details.phone], ["Contact people get", listing.contact?.value],
          ["Price", listing.weekFrom && listing.weekTo && priceText({ weekFrom: listing.weekFrom, weekTo: listing.weekTo })], ["In their words", listing.about]]
          .map(([k, v]) => <div key={k} className="flex flex-col"><dt className="text-tiny text-muted">{k}</dt><dd className="m-0 break-words">{v || "Missing"}</dd></div>)}
      </dl>
      {listing.service && checksFor(listing.service).map((kind) => {
        const of = chef.checks.filter((c) => c.kind === kind), sent = of.find((c) => c.state !== "verified") ?? of[0], done = !chef.missing.includes(kind);
        const waits = !done || sent?.state === "given", paper = kind === "food_safety" || kind === "kitchen" || kind === "insurance";
        return <CardFrame key={kind} as="section" size="sm" level="inset" title={CHECK_LABELS[kind]} titleAs="h3"
          aside={<Tag tone={done ? "sage" : sent?.state === "refused" ? "red" : "yellow"} size="md">{done ? "Checked" : sent?.state === "refused" ? "Refused" : "To check"}</Tag>}>
          {sent?.reference && <p className="m-0 break-words text-caption text-charcoal">
            {[sent.issuer, sent.reference, sent.expiresOn && `until ${dayText(sent.expiresOn)}`].filter(Boolean).join(" · ")}</p>}
          {waits && <p className="m-0 text-caption text-muted">{HOW[kind]}</p>}
          {!chef.mine && <div className="flex flex-wrap gap-2">
            {waits && button("It checks out", () => { void act({ action: "verify", kind, ...(kind === "background" && { expiresOn: nextYear() }) }); }, "primary", paper && !sent)}
            {(done || (paper ? sent?.state === "given" : sent?.state !== "refused")) && button(done ? "Take it back" : "Refuse", () => { void act({ action: "refuse", kind }); })}
          </div>}
        </CardFrame>;
      })}
      {!chef.mine && <div className="flex flex-col gap-3">
        {chef.status === "submitted" && <Button variant="primary" size="lg" block disabled={busy || chef.missing.length > 0}
          onClick={() => { void act({ action: "approve" }); }}>{chef.missing.length > 0 ? "Approve, once all is checked" : chef.live ? "Approve the changes" : "Approve"}</Button>}
        <div className="flex flex-wrap gap-2">
          {(chef.heldBy || chef.reports.length > 0) && button(chef.heldBy ? "Put back on the list" : "Close the reports", () => { void act({ action: "release" }); }, "primary")}
          {chef.featured ? button("Stop featuring", () => { void act({ action: "unfeature" }); })
            : chef.live && (["pick", "paid"] as const).map((k) => button(ASKS[k].title, () => setAsked(k)))}
          {(chef.live && !chef.heldBy ? ["changes", "hold", "decline"] as const : ["changes", "decline"] as const).map((k) => button(ASKS[k].title, () => setAsked(k)))}
        </div>
        {asked && <form ref={words} className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); answer(); }}>
          <TextBox label={ASKS[asked].label} value={text} rows={3} max={asked === "pick" || asked === "paid" ? 160 : 500} onChange={setText} />
          <Button type="submit" variant={asked === "decline" || asked === "hold" ? "danger" : "primary"} block disabled={!text.trim()}
            status={busy ? "pending" : "idle"}>{ASKS[asked].button}</Button>
        </form>}
      </div>}
      {error && <Notice tone="error" title={error} />}
    </div>
  </Sheet>;
}

/** For the reviewers: what waits first. Nobody else gets an answer from the server here. */
export default function ChefReview() {
  const page = useChefs<{ chefs: ReviewChef[] }>("/review");
  const [open, setOpen] = useState<string | null>(null);
  const chefs = page.data?.chefs ?? [], chef = chefs.find((c) => c.id === open);
  return <ChefsPage title="Check chefs" back={{ href: "/chefs", label: "Chefs" }} {...page}>
    {page.data && chefs.length === 0 && <EmptyState title="Nothing to check" body="New applications and reports show up here." />}
    {chefs.length > 0 && <CardFrame as="section" aria-label="Chefs"><div className="flex flex-col">{chefs.map((c) => {
      const [tone, label] = tagOf(c);
      return <ListRow key={c.id} title={c.listing.name ?? c.liveName ?? "No name yet"} meta={c.listing.city && `${c.listing.city}, ${c.listing.state}`}
        trailing={<Tag tone={tone} size="md">{label}</Tag>} onClick={() => setOpen(c.id)} />;
    })}</div></CardFrame>}
    {chef && <OneChef key={chef.id} chef={chef} send={page.send} onClose={() => setOpen(null)} />}
  </ChefsPage>;
}
