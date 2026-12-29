"use client";
import { useEffect, useId, useRef, useState } from "react";
import type { PlanCounts, PlanWeekView } from "@/components/shopping/flow/usePlanWeek";
import Button from "@/components/ui/Button";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import { weekdayName } from "@/lib/coach/actions/copy";
import type { ProposedMeal, WeekProposal } from "@/lib/shopping/week/plan";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const headline = ({ before, after, varied }: PlanCounts) => { const other = varied ? "More variety" : "Other meals";
  return after < before ? `${count(after, "food")} to buy instead of ${before}` : after === before ? `${other}, and as many foods to buy` : `${other}, with ${count(after - before, "more food")} to buy`; };
const repeatLine = ({ before, after }: WeekProposal["repeats"]) => (after >= before ? "" : after === 0 ? "No meal has the same main food as the one before it that day, or as the same meal the day before. " : "Main foods come back less often. ");
const byDay = (meals: readonly ProposedMeal[]) => [...new Set(meals.map((m) => m.date))].map((date) => ({ date, meals: meals.filter((m) => m.date === date) }));

/** The offer above the week's foods. The meals are shown before anything is saved. */
export default function PlanWeek({ view, days, off }: { view: PlanWeekView; days: number; off: boolean }) {
  const { state, problem, busy } = view, [open, setOpen] = useState(false), panelId = `${useId().replace(/:/g, "")}-week`;
  const box = useRef<HTMLElement>(null), was = useRef(state.kind);
  // The pressed button is gone in the next state: the keyboard and the screen reader go on here.
  useEffect(() => {
    if (was.current === state.kind) return;
    was.current = state.kind;
    if (document.activeElement === document.body || document.activeElement === null) box.current?.focus({ preventScroll: true });
  }, [state.kind]);
  const span = days === 1 ? "day" : days >= 7 ? "week" : `${days} days`;
  return <section ref={box} tabIndex={-1} aria-label={`Plan my ${span}`} className="flex flex-col gap-3 outline-none">
    {problem && <Notice tone="error" title={problem} />}
    {(state.kind === "idle" || state.kind === "looking") && <div className="week-plan flex flex-col items-start gap-3 rounded-2xl p-4">
      <p className="m-0 text-caption text-charcoal"><span className="font-semibold">Fewer foods to buy.</span> I can plan your {span} so your meals share more foods.</p>
      <Button size="sm" status={state.kind === "looking" ? "pending" : "idle"} disabled={off || busy} onClick={view.look}>Plan my {span}</Button>
      {state.kind === "looking" && <span role="status" className="sr-only">Planning your {span}</span>}
    </div>}
    {state.kind === "same" && <Notice tone="neutral" title="Your meals already share their foods." onDismiss={view.keep}>I have nothing better for these days.</Notice>}
    {state.kind === "proposal" && <div className="week-plan flex flex-col gap-3 rounded-2xl p-4">
      <div role="status" className="flex flex-col gap-1">
        <p className="m-0 text-body font-semibold text-charcoal">{headline(state.counts)}</p>
        <p className="m-0 text-caption text-muted">{repeatLine(state.proposal.repeats)}Meals you set or had already stay as they are.</p>
      </div>
      <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((v) => !v)}
        className="tap flex min-h-11 items-center justify-between gap-2 text-left text-caption font-semibold text-charcoal">
        {count(state.proposal.meals.length, "meal")} on {count(byDay(state.proposal.meals).length, "day")}<span className="font-medium text-muted">{open ? "Hide" : "See them"}</span></button>
      <DisclosurePanel id={panelId} open={open} keepMounted={false} className="flex flex-col gap-3">
        {byDay(state.proposal.meals).map(({ date, meals }) => <section key={date} aria-label={weekdayName(date)} className="flex flex-col gap-1">
          <h3 className="m-0 text-overline uppercase text-muted">{weekdayName(date)}</h3>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">{meals.map((m) => <li key={m.slot} className="flex flex-col">
            <span className="text-tiny text-muted">{m.label}</span><span className="text-caption text-charcoal">{m.title}</span></li>)}</ul>
        </section>)}
      </DisclosurePanel>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" status={busy ? "pending" : "idle"} onClick={view.save}>Use these meals</Button>
        <Button variant="quiet" disabled={busy} onClick={view.keep}>Keep mine</Button>
      </div>
    </div>}
    {state.kind === "saved" && <Notice tone="success" title="Your meals are planned." action={{ label: "Undo", ariaLabel: "Undo the planned meals", onClick: view.undo, disabled: busy }}>
      {headline(state.counts)}.</Notice>}
    {state.kind === "undone" && <Notice tone="neutral" title={state.note ?? "Your meals are what they were."} onDismiss={view.keep} />}
  </section>;
}
