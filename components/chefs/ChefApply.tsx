"use client";
import { useState } from "react";
import ApplySteps from "@/components/chefs/ApplySteps";
import MyListing from "@/components/chefs/MyListing";
import { ChefsPage } from "@/components/chefs/page";
import Notice from "@/components/ui/Notice";
import { useChefs } from "@/lib/chefs/client";
import type { ChefStep } from "@/lib/chefs/form";
import type { ChefMe } from "@/lib/chefs/types";

/** Become a chef partner: a normal account answers a few questions, and later sees here where it stands. */
export default function ChefApply() {
  const page = useChefs<ChefMe>("/me");
  const [open, setOpen] = useState<ChefStep | null>(null);
  const chef = page.data?.chef ?? null, fresh = !chef || (chef.status === "draft" && !chef.live);
  const asked = chef && !chef.held && (chef.status === "draft" || (open && chef.status === "changes")) ? chef.note : "";
  return <ChefsPage title="Cook for others" back={{ href: "/chefs", label: "Chefs" }} {...page}>
    {page.clash && <Notice tone="error" title={page.clash} />}
    {asked && <Notice tone="attention" title="What we asked you to change">{asked}</Notice>}
    {page.data && (fresh || open
      ? <ApplySteps key={`${open ?? "all"} ${page.clashes}`} chef={chef} start={open ?? undefined} send={page.send} onLeave={() => setOpen(null)} />
      : <MyListing chef={chef!} leads={page.data.leads} send={page.send} onOpen={setOpen} />)}
  </ChefsPage>;
}
