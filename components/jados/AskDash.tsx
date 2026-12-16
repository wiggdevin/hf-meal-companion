"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import { useCapabilities } from "@/components/CapabilitiesProvider";
import { queueCoachDockText } from "@/components/coach/use-dock-submit";
import { askInPage } from "@/components/dock/ask-in-page";
import Button from "@/components/ui/Button";
import { Icon } from "./Kit";
import { dismissSheet, pullSheet, tapFeedback } from "./phone-motion";

const ProgramBuilder = dynamic(() => import("@/components/training/ProgramBuilder"), { ssr: false });

export const questions = {
  swap: "What could I swap in this recipe? Compare portions and macro changes.",
  plan: "Adapt this workout to my week. Show me a plan to review first.",
  basket: "Make a shopping list from these ingredients. Let me review it before saving.",
  research: "Compare these meals for after my run. Which fits my time and budget?",
  today: "What could I have instead for dinner tonight? Show the impact on my day.",
};

/** A post never travels with a chat until the person sees and sends the exact text. */
export default function AskDash({ title, context, flow, label = "Ask Dash" }: {
  title: string; context: string; flow: keyof typeof questions; label?: string;
}) {
  const { coach } = useCapabilities();
  const [intent, setIntent] = useState(flow);
  const [question, setQuestion] = useState("");
  const [attached, setAttached] = useState(false);
  const [error, setError] = useState("");
  const [builderOpen, setBuilderOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const handoffRef = useRef(false);
  const titleId = useId();
  const text = question.trim() + (attached ? "\n\nSource · " + title + "\n" + context : "");
  function handleClose() {
    const handedOff = handoffRef.current;
    handoffRef.current = false;
    if (handedOff) return;
    const active = document.activeElement;
    const movedOutside = active instanceof HTMLElement && active !== document.body && !dialog.current?.contains(active);
    if (!movedOutside && triggerRef.current?.isConnected) triggerRef.current.focus({ preventScroll: true });
  }
  return <>
    <button ref={triggerRef} type="button" className="ask-trigger" aria-label={label} aria-haspopup="dialog" onClick={() => {
      handoffRef.current = false;
      setError("");
      setIntent(flow);
      setQuestion(questions[flow]);
      setAttached(true);
      dialog.current?.showModal();
      tapFeedback("select");
    }}><Icon name="star" size={17} /><span>Ask</span></button>
    <dialog ref={dialog} className="pass-sheet" aria-modal="true" aria-labelledby={titleId}
      onClose={handleClose}
      onClick={(event) => { if (event.target === dialog.current) dismissSheet(dialog.current); }}>
      <div className="sheet">
        <div className="sheetTitle" data-pull-handle="" onPointerDown={pullSheet}><span id={titleId}>{label}</span><button type="button" aria-label="Close" onClick={() => dismissSheet(dialog.current)}><Icon name="x" /></button></div>
        {attached && <div className="attached-post">
          <details><summary>{title}</summary><p>{context}</p></details>
          <button type="button" aria-label="Remove source" onClick={() => setAttached(false)}><Icon name="x" size={16} /></button>
        </div>}
        <div className="dash-prompts" role="group" aria-label="Prompt templates">{(Object.keys(questions) as (keyof typeof questions)[]).map((key, i) =>
          <button type="button" key={key} aria-pressed={intent === key} onClick={() => { setIntent(key); setQuestion(questions[key]); }}>
            {["Swap", "Workout", "Basket", "Compare", "Tonight"][i]}</button>)}</div>
        {intent === "plan" && (
          <div className="flex flex-col gap-2">
            <p className="m-0 text-overline uppercase text-muted">Plan a training week</p>
            <Button
              variant="secondary"
              block
              onClick={() => {
                setBuilderOpen(true);
                dismissSheet(dialog.current);
                tapFeedback("select");
              }}
            >
              Build a program from this
            </Button>
          </div>
        )}
        <textarea rows={3} maxLength={2000} value={question} onChange={(event) => setQuestion(event.target.value)}
          aria-label="Question for Dash" />
        <p>Only your question{attached && " and the displayed source text"} will be added to your chat.</p>
        {(!coach || text.length > 2000 || error) && <p role="alert" aria-live="assertive">{!coach ? "Chat is unavailable." :
          text.length > 2000 ? "Shorten the question or remove the source." : error}</p>}
        {coach && question.trim() && text.length <= 2000 && <Link className="primary" href="/coach" prefetch={false}
          onNavigate={(event) => {
            if (!queueCoachDockText(text)) { event.preventDefault(); setError("Finish the pending question first."); }
            else {
              handoffRef.current = true;
              dialog.current?.close();
              if (askInPage()) event.preventDefault();
            }
          }}>Send to Dash <Icon name="send" size={16} /></Link>}
      </div>
    </dialog>
    {builderOpen && (
      <ProgramBuilder
        variant="sheet"
        source={attached ? { title } : undefined}
        onClose={() => setBuilderOpen(false)}
      />
    )}
  </>;
}
