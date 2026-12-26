"use client";

import { openCoach } from "@/components/dock/open-coach";
import { attachSource } from "@/components/dock/unsent";
import { askSource, type SourceFlow } from "@/lib/coach/source";
import { Icon } from "./Kit";
import { tapFeedback } from "./phone-motion";

/** Opens Dash about what is on the page. Dash shows the exact `context`, and nothing is sent before a question is. */
export default function AskDash({ title, context, flow, label = "Ask Dash" }: {
  title: string; context: string; flow: SourceFlow; label?: string;
}) {
  return <button type="button" className="ask-trigger" aria-label={label} aria-haspopup="dialog" onClick={() => {
    const source = askSource(title, context, flow);
    tapFeedback("select");
    if (!openCoach({ source })) attachSource(source); // On `/coach` this button is in Dash already.
  }}><Icon name="star" size={17} /><span>Ask</span></button>;
}
