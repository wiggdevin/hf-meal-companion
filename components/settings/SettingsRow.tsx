"use client";
import { useState, type ReactNode } from "react";
import Disclosure from "@/components/ui/Disclosure";
import { CAPTION } from "./settings-styles";

/**
 * One line of a settings menu: what it is, what is set now, and the controls behind a tap. Its content mounts at the first
 * opening, so a closed row asks the server for nothing, and stays mounted after, so a save that fails late can still say so.
 * `mounted`: this content has work to do before anyone opens it.
 */
export default function SettingsRow({ id, title, summary, open, onOpenChange, divider = true, mounted = false, children }: {
  id: string; title: string; summary: ReactNode; open: boolean; onOpenChange: (open: boolean) => void; divider?: boolean; mounted?: boolean; children: ReactNode;
}) {
  const [seen, setSeen] = useState(open);
  if ((open || mounted) && !seen) setSeen(true);
  return <section id={id} tabIndex={-1} aria-label={title} className="jados-setting outline-none! [&_:is(a,button,input)]:scroll-mb-[calc(110px+var(--safe-bottom))]">
    <Disclosure variant="row" heading={2} divider={divider} open={open} onOpenChange={onOpenChange} titleClassName="flex flex-col gap-0.5 py-1"
      bodyClassName="flex flex-col gap-6 pb-5 pt-2" title={<>
        <span className="text-body-md font-semibold text-charcoal">{title}</span>
        <span className={`min-h-5 ${CAPTION}`}>{summary}</span></>}>{seen && children}</Disclosure>
  </section>;
}
