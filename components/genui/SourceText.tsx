"use client";

import { useId, useState } from "react";
import AutoHeight from "@/components/ui/AutoHeight";

/** Words from the page that go with a question, exactly as they are sent. A long text is folded, and opens in place. */
export default function SourceText({ text }: { text: string }) {
  const id = useId(), [open, setOpen] = useState(false), long = text.length > 220 || text.split("\n").length > 6;
  return <div className="gen-source">
    <AutoHeight><p id={id} data-folded={(long && !open) || undefined}>{text}</p></AutoHeight>
    {long && <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((on) => !on)}>{open ? "Show less" : "Show all"}</button>}
  </div>;
}
