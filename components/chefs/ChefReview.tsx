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
import { cleanText } from "@/lib/chefs/form";
import { CHECK_LABELS, dayText, priceText, serviceText } from "@/lib/chefs/labels";
import { CHEF_MOST, CHEF_PAGE, checksFor, REPORT_KINDS, type ChefCheck, type CheckKind, type ReviewAction, type ReviewChef, type ReviewList } from "@/lib/chefs/types";

/** How to check it. The answer is only as good as the source, so the source is never the chef. */
const HOW: Record<CheckKind, string> = {
  identity: "See a photo ID with this legal name and the same face. Don't keep a copy.",
  food_safety: "Look the number up with whoever gave it. ServSafe has a public search. It must be the manager kind.",
  kitchen: "Call the health department, with a number from its own site. The permit must name this chef or their business and this kitchen, cover cooked meals to go, and be no home kitchen. If they also sell through shops or gyms, ask for the state registration. If they pack in airless bags (vacuum, sous vide, cook-chill), ask for the state's written approval.",
  insurance: "Call the insurer, with a number from its own site. $1 million a claim or more, and food is covered.",
  background: "Order it at the screening company, once the chef signed its forms. Read it there and keep no copy. Never look up court records yourself. It counts for one year, then order a new one. Before you refuse, the company sends the chef the report and you wait at least 5 working days. After you refuse, it sends a letter with its name and address.",
  tasting: "Taste the food, and pay for it. For a chef who comes home, watch them cook once.",
};
type Asked = "changes" | "reopen" | "decline" | "hold" | "pick" | "paid";
const ASKS: Record<Asked, { title: string; label: string; button: string }> = {
  changes: { title: "Ask for a change", label: "What should change? The chef reads this.", button: "Send to the chef" },
  reopen: { title: "Open it again", label: "What should change? The chef reads this and can send it again.", button: "Let them send it again" },
  decline: { title: "Decline", label: "Why? The chef reads this.", button: "Decline this chef" },
  hold: { title: "Pause", label: "Why? The chef reads this. You can leave it empty.", button: "Take off the list" },
  pick: { title: "Feature", label: "Why this chef? People read this. Name any tie to us.", button: "Put on top" },
  paid: { title: "Sponsor", label: "What do people read? It says Sponsored too.", button: "Put on top, as sponsored" },
};
const dayIn = (years: number, days: number) => {
  const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() + years, d.getUTCMonth(), d.getUTCDate() + days); return d.toISOString().slice(0, 10);
};
/** A check is about one person, and a kitchen permit about one state too. With another name or state it is to be done again. */
const whyAgain = ({ details }: ReviewChef, was: ChefCheck) => (was.person === details.legalName
  ? "The state changed since this check. Do it again." : `This was checked for ${was.person ?? "another name"}. Do it again for the legal name above.`);
const paperText = (c: ChefCheck) => [c.issuer, c.reference, c.expiresOn && `until ${dayText(c.expiresOn)}`].filter(Boolean).join(" · ");
const tagOf = (c: ReviewChef): [TagTone, string] => (c.reports.length > 0 || c.heldBy === "report" ? ["red", "Reported"]
  : c.heldBy ? ["red", "Paused"] : c.status === "declined" ? ["neutral", "Declined"] : c.status === "submitted" ? ["yellow", "Waiting"] : c.listed ? ["sage", "Listed"] : ["neutral", "Not listed"]);

function OneChef({ chef, send, onClose }: { chef: ReviewChef; send: (body: object) => Promise<string | null>; onClose: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null), [text, setText] = useState(""), words = useRef<HTMLFormElement>(null);
  const wrong = useRef<HTMLDivElement>(null);
  useEffect(() => { if (asked) words.current?.querySelector("textarea")?.focus(); }, [asked]);
  // The sheet is long: the words at its end come into view.
  useEffect(() => { if (error) wrong.current?.focus(); }, [error]);
  const { listing, details } = chef;
  const asks: Asked[] = chef.status === "declined" ? ["reopen"] : [...(chef.live && !chef.featured ? ["pick", "paid"] as const : []), "changes",
    ...(chef.live && !chef.heldBy ? ["hold"] as const : []), "decline"];
  const form = asks.find((k) => k === asked); // a colleague's answer can take the question away
  const act = async (action: ReviewAction) => {
    if (busy) return; setBusy(true); setError(null); const said = await send({ id: chef.id, rev: chef.rev, ...action }); setBusy(false);
    setError(said); if (!said) { setAsked(null); setText(""); }
  };
  const answer = () => {
    const said = cleanText(text); if (!form || !(said || form === "hold")) return;
    void act(form === "pick" || form === "paid" ? { action: "feature", as: form, why: said.replace(/\s+/g, " ") } : { action: form, note: said });
  };
  const button = (label: string, onClick: () => void, off = false) =>
    <Button key={label} variant="secondary" size="sm" disabled={busy || off} onClick={onClick}>{label}</Button>;
  const kinds = listing.service ? checksFor(listing.service) : [], 
    open = kinds.filter((k) => chef.missing.includes(k) || chef.checks.some((c) => c.kind === k && c.state === "given"));
  return <Sheet title={listing.name ?? "No name yet"} subtitle={listing.service && `${serviceText(listing.service)} · ${listing.city}, ${listing.state}`} onClose={onClose}>
    <div className="flex flex-col gap-4">
      {chef.mine && <Notice tone="attention" title="This is your own listing. Somebody else has to check it." />}
      {chef.status === "declined" && <Notice tone="attention" title="This chef was declined.">{chef.note}</Notice>}
      {chef.reports.map((r, i) => <Notice key={`${r.at}-${i}`} tone="error" title={`${REPORT_KINDS[r.kind]} · ${dayText(r.at)}`}>{r.detail || "No more was said."}</Notice>)}
      <dl className="m-0 flex flex-col gap-2 text-body text-charcoal">
        {[["Legal name", details.legalName], ["Phone, for us only", details.phone], ["Contact people get", listing.contact?.value],
          ["Price", listing.weekFrom && listing.weekTo && priceText({ weekFrom: listing.weekFrom, weekTo: listing.weekTo })], ["In their words", listing.about]]
          .map(([k, v]) => <div key={k} className="flex flex-col"><dt className="text-tiny text-muted">{k}</dt><dd className="m-0 break-words">{v || "Missing"}</dd></div>)}
      </dl>
      <p className="m-0 text-caption text-muted">Read their words for promises about allergies and health, for care of old or sick people, and for titles nobody proved. The app does not catch them all.</p>
      {listing.service === "home" && <p className="m-0 text-caption text-charcoal">Ask in which counties they cook, and approve only if each one is on your list of counties that said yes. Some want a signed paper from the chef first. Tell the chef which ones are open.</p>}
      {kinds.map((kind) => {
        const of = chef.checks.filter((c) => c.kind === kind && (c.fits || c.state === "verified")), paper = kind === "food_safety" || kind === "kitchen" || kind === "insurance";
        const [good, waiting, refused] = (["verified", "given", "refused"] as const).map((state) => of.find((c) => c.state === state));
        const done = !chef.missing.includes(kind), late = done ? refused : undefined; // a newer paper, refused while this one holds
        const before = good && !good.fits ? good : null; // checked, for another person or state
        // The row that both buttons act on: the paper that waits, else the one the tag speaks about.
        const sent = waiting ?? (done ? good : refused ?? good), waits = !done || waiting !== undefined;
        const past = (c?: ChefCheck) => Boolean(c?.expiresOn && c.expiresOn < dayIn(0, 0)), over = past(sent) && (paper || sent?.state !== "refused");
        const [tone, label]: [TagTone, string] = !done && sent?.state === "refused" ? ["red", "Refused"] : over ? ["red", "Ran out"]
          : waiting && done ? ["yellow", "New one to check"] : done ? ["sage", "Checked"] : ["yellow", "To check"];
        const again = !waits && kind === "background" && Boolean(good?.expiresOn && good.expiresOn < dayIn(0, 60)); // a new one is due
        const verify = () => { void act({ action: "verify", kind, ...(kind === "background" && { expiresOn: dayIn(1, 0) }) }); };
        return <CardFrame key={kind} as="section" size="sm" level="inset" title={CHECK_LABELS[kind]} titleAs="h3" aside={<Tag tone={tone} size="md">{label}</Tag>}>
          {sent?.reference && <p className="m-0 break-words text-caption text-charcoal">{paperText(sent)}</p>}
          {waiting && done && good && <p className="m-0 break-words text-caption text-muted">{`Checked before: ${paperText(good)}`}</p>}
          {late && <p className="m-0 break-words text-caption text-charcoal">{`Refused, a newer one: ${paperText(late)}${past(late) ? ". It has run out." : ""}`}</p>}
          {before && <p className="m-0 break-words text-caption text-charcoal">{whyAgain(chef, before)}</p>}
          {over && <p className="m-0 text-caption text-charcoal">{paper ? "This paper has run out. The chef has to send a new one." : "This check has run out. Do it again."}</p>}
          {(again || (waits && !(paper && over))) && <p className="m-0 text-caption text-muted">{HOW[kind]}</p>}
          {!chef.mine && <div className="flex flex-wrap gap-2">
            {waits && button("It checks out", verify, paper && (over || (!before && of.every((c) => c.state === "verified"))))}
            {late && button("The newer one checks out", verify, past(late))}
            {again && button("Checked again", verify)}
            {(done || (paper ? sent?.state === "given" || (before && sent === before) : sent?.state !== "refused")) &&
              button(waits ? "Refuse" : "Take it back", () => { void act({ action: "refuse", kind }); })}
          </div>}
        </CardFrame>;
      })}
      {!chef.mine && <div className="flex flex-col gap-3">
        {chef.status === "submitted" && <Button variant="primary" size="lg" block disabled={busy || open.length > 0}
          onClick={() => { void act({ action: "approve" }); }}>{open.length > 0 ? "Approve, once all is checked" : chef.live ? "Approve the changes" : "Approve"}</Button>}
        <div className="flex flex-wrap gap-2">
          {(chef.heldBy || chef.reports.length > 0) && button(chef.live && chef.heldBy ? "Put back on the list" : "Close the reports", () => { void act({ action: "release" }); })}
          {chef.featured && button("Stop featuring", () => { void act({ action: "unfeature" }); })}
          {asks.map((k) => button(ASKS[k].title, () => { if (k !== asked) setText(""); setAsked(k); }))}
        </div>
        {form && <form ref={words} className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); answer(); }}>
          <TextBox label={ASKS[form].label} value={text} rows={3} max={form === "pick" || form === "paid" ? 160 : 500} onChange={setText} />
          <Button type="submit" variant={form === "decline" || form === "hold" ? "danger" : "primary"} block disabled={form !== "hold" && !text.trim()}
            status={busy ? "pending" : "idle"}>{ASKS[form].button}</Button>
        </form>}
      </div>}
      {error && <div ref={wrong} tabIndex={-1} className="outline-none"><Notice tone="error" title={error} /></div>}
    </div>
  </Sheet>;
}

/** For the reviewers: what waits first. Nobody else gets an answer from the server here. */
export default function ChefReview() {
  const [take, setTake] = useState(CHEF_PAGE), page = useChefs<ReviewList>(`/review?take=${take}`);
  const [open, setOpen] = useState<string | null>(null);
  const chefs = page.data?.chefs ?? [], chef = chefs.find((c) => c.id === open);
  return <ChefsPage title="Check chefs" back={{ href: "/chefs", label: "Chefs" }} {...page}>
    {page.data && chefs.length === 0 && <EmptyState title="Nothing to check" body="New applications and reports show up here." />}
    {chefs.length > 0 && <CardFrame as="section" aria-label="Chefs"><div className="flex flex-col">{chefs.map((c) => {
      const [tone, label] = tagOf(c);
      return <ListRow key={c.id} title={c.listing.name ?? c.liveName ?? "No name yet"} meta={c.listing.city && `${c.listing.city}, ${c.listing.state}`}
        trailing={<Tag tone={tone} size="md">{label}</Tag>} onClick={() => setOpen(c.id)} />;
    })}</div></CardFrame>}
    {page.data?.more && (take < CHEF_MOST || page.loading
      ? <Button variant="secondary" block status={page.loading ? "pending" : "idle"} onClick={() => setTake(Math.min(take + CHEF_PAGE, CHEF_MOST))}>Show more</Button>
      : !page.error && <p className="m-0 px-1 text-caption text-muted">{`These are the ${CHEF_MOST} most urgent ones.`}</p>)}
    {chef && <OneChef key={chef.id} chef={chef} send={page.send} onClose={() => setOpen(null)} />}
  </ChefsPage>;
}
