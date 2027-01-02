"use client";

import { useId } from "react";
import { openCoach } from "@/components/dock/open-coach";
import { attachSource } from "@/components/dock/unsent";
import { askSource, type SourceFlow } from "@/lib/coach/source";
import DashFace from "@/components/dash/DashFace";
import { Icon } from "./Kit";
import { tapFeedback } from "./phone-motion";

/** Opens Dash about what is on the page. Dash shows the exact `context`, and nothing is sent before a question is. */
export default function AskDash({ title, context, flow, guide, label = "Ask Dash" }: {
  title: string; context: string; flow: SourceFlow; guide?: string; label?: string;
}) {
  const hint=useId();
  return <button aria-describedby={guide?hint:undefined} type="button" className={guide ? "guide-ask" : "ask-trigger"} aria-label={label} aria-haspopup="dialog" onClick={() => {
    if (guide && openCoach()) return;
    const source = askSource(title, context, flow);
    tapFeedback("select");
    if (!openCoach({ source })) attachSource(source); // On `/coach` this button is in Dash already.
  }}>{guide ? <><DashFace size={44} state="idle" /><span><b>Ask Dash</b><small id={hint}>{guide}</small></span><Icon name="star" size={17} /></>
    : <><Icon name="star" size={17} /><span>Ask</span></>}</button>;
}
