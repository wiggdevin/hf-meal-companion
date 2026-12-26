"use client";
import { useState } from "react";
import ApplySteps from "@/components/chefs/ApplySteps";
import MyListing from "@/components/chefs/MyListing";
import { ChefsPage } from "@/components/chefs/page";
import Notice from "@/components/ui/Notice";
import { useChefs } from "@/lib/chefs/client";
import { draftOf, formOf, type ChefStep } from "@/lib/chefs/form";
import type { ChefMe } from "@/lib/chefs/types";

const answers = ({ chef }: ChefMe) => JSON.stringify(draftOf(formOf(chef)));
/** A reviewer who ticks a check while the chef is typing changes no answer, so the save goes through. Sending waits when
 *  the reviewer wrote something new: the chef has to read that first. */
const again = (body: object, was: ChefMe, now: ChefMe) => (now.chef && answers(was) === answers(now)
  && ((body as { action?: string }).action !== "send" || was.chef?.note === now.chef.note) ? { ...body, rev: now.chef.rev } : null);

/** Become a chef partner: a normal account answers a few questions, and later sees here where it stands. */
export default function ChefApply() {
  const page = useChefs<ChefMe>("/me", again);
  const [open, setOpen] = useState<ChefStep | null>(null);
  const chef = page.data?.chef ?? null, fresh = !chef || (chef.status === "draft" && !chef.live);
  const asked = chef && (chef.status === "draft" || (chef.status === "changes" && (open || chef.held))) ? chef.note : "";
  return <ChefsPage title="Cook for others" back={{ href: "/chefs", label: "Chefs" }} {...page}>
    {page.clash && <Notice tone="error" title={page.clash} />}
    {asked && <Notice tone="attention" title="What we asked you to change">{asked}</Notice>}
    {page.data && (fresh || open
      ? <ApplySteps key={`${open ?? "all"} ${page.clashes}`} chef={chef} start={open ?? undefined} send={page.send} onLeave={() => setOpen(null)} />
      : <MyListing chef={chef!} leads={page.data.leads} send={page.send} onOpen={setOpen} />)}
  </ChefsPage>;
}
