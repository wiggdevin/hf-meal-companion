"use client";
import { useState } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import ListRow from "@/components/ui/ListRow";
import Notice from "@/components/ui/Notice";
import Tag, { type TagTone } from "@/components/ui/Tag";
import type { ChefStep } from "@/lib/chefs/form";
import { CHECK_LABELS, COOKS_AT, dayText, priceText } from "@/lib/chefs/labels";
import { checksFor, PAPERS, type ChefCheck, type CheckKind, type MyChef } from "@/lib/chefs/types";

const listOf = (kinds: CheckKind[]) => new Intl.ListFormat("en-US").format(kinds.map((k) => CHECK_LABELS[k].toLowerCase().replace("id", "ID")));
const ranOut = ({ expiresOn }: ChefCheck) => expiresOn !== null && expiresOn < new Date().toISOString().slice(0, 10);
/** Where a chef stands, in one line and at most one thing to do. */
function standing(chef: MyChef): { title: string; body: string } {
  if (chef.status === "declined") return { title: "Not this time", body: chef.note };
  if (chef.held) return { title: "Your listing is paused", body: chef.heldWhy || "We are looking into something and will call you." };
  if (chef.status === "changes") return { title: "One thing to change", body: chef.note };
  if (chef.away) return { title: "You are on a break", body: "Nobody sees your listing until you come back." };
  if (chef.live && !chef.listed) return { title: "Your listing is off", body: chef.missing.length > 0 ? `This has to be checked again: ${listOf(chef.missing)}.`
    : chef.status === "submitted" ? "It comes back when we have looked at what you changed."
      : chef.status === "draft" ? "It comes back when you have sent your changes and we have looked at them." : "We list no chefs in your state for now." };
  const waits = chef.status === "submitted" ? "We are looking at what you changed." : chef.status === "draft" ? "You have changes you did not send yet." : "";
  if (chef.listed) return { title: "You are listed", body: waits };
  return { title: "We have your application", body: "We check your papers and call you to taste your food." };
}
function stateOf(chef: MyChef, kind: CheckKind): [tone: TagTone, label: string] {
  // A no for another name or state says nothing about this one.
  const of = chef.checks.filter((c) => c.kind === kind && (c.fits || c.state === "verified")), done = !chef.missing.includes(kind);
  if (of.some((c) => c.state === "refused")) return ["red", "Not accepted"];
  const given = of.find((c) => c.state === "given");
  if (given) return ranOut(given) ? ["red", "Ran out"] : ["yellow", done ? "New one waiting" : "Waiting for us"];
  if (done) return ["sage", "Checked"];
  if (of.some((c) => !c.fits && !ranOut(c))) return ["yellow", "Waiting for us"]; // checked for another name or state
  return of.some(ranOut) ? ["red", "Ran out"] : ["neutral", PAPERS.some((p) => p === kind) ? "To do" : "We call you"];
}

export default function MyListing({ chef, leads, send, onOpen }: {
  chef: MyChef; leads: number; send: (body: object) => Promise<string | null>; onOpen: (step: ChefStep) => void;
}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const { listing } = chef, { title, body } = standing(chef), edits = chef.status !== "declined";
  const away = async () => { setBusy(true); setError(await send({ action: "away", away: !chef.away })); setBusy(false); };
  const rows: [step: ChefStep, title: string, meta: string][] = [
    ["basics", listing.name ?? "Your name", listing.weekFrom && listing.weekTo ? priceText({ weekFrom: listing.weekFrom, weekTo: listing.weekTo }) : ""],
    ["food", "Your food", listing.about ?? ""], ["contact", "How people reach you", listing.contact?.value ?? ""],
    ["service", "Where you cook", listing.service ? COOKS_AT[listing.service] : ""],
    ["person", "Your legal name and phone", chef.details.legalName ?? ""],
  ];
  return <>
    <CardFrame as="section" size="lg" title={title}>
      {body && <p className="m-0 text-body text-graphite">{body}</p>}
      {chef.listed && <p className="m-0 text-body text-graphite">
        {`${leads === 1 ? "1 person" : `${leads} people`} asked for your contact in the last 30 days.`}</p>}
      {edits && (chef.status === "changes" || (chef.status === "draft" && chef.live)) &&
        <Button variant="primary" size="lg" block onClick={() => onOpen("send")}>Check and send</Button>}
      {chef.live && !chef.held && <Button variant="secondary" block status={busy ? "pending" : "idle"}
        onClick={() => { void away(); }}>{chef.away ? "Come back" : "Take a break"}</Button>}
      {error && <Notice tone="error" title={error} />}
    </CardFrame>
    {edits && listing.service && <CardFrame as="section" title="Your listing">
      <p className="m-0 text-caption text-muted">Tap a line to change it. We look at it before people see it.</p>
      <div className="flex flex-col">
        {rows.map(([step, name, meta]) => <ListRow key={step} title={name} meta={meta} truncate onClick={() => onOpen(step)} />)}
        {checksFor(listing.service).map((kind) => {
          const [tone, label] = stateOf(chef, kind), paper = PAPERS.find((p) => p === kind);
          const until = chef.checks.find((c) => c.kind === kind && c.state === "verified" && (!chef.missing.includes(kind) || ranOut(c)))?.expiresOn;
          return <ListRow key={kind} title={CHECK_LABELS[kind]} meta={until ? `Until ${dayText(until)}` : undefined}
            trailing={<Tag tone={tone} size="md">{label}</Tag>} onClick={paper ? () => onOpen(paper) : undefined} />;
        })}
      </div>
    </CardFrame>}
  </>;
}
