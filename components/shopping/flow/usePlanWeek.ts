"use client";
/** "Plan my week" inside the grocery sheet: look, propose, save on one tap, and take it back on another. */
import { useEffect, useRef, useState } from "react";
import { errMsg } from "@/components/shopping/shared";
import type { SlotUndoState } from "@/lib/coach/apply-shared";
import type { AccountHandle } from "@/lib/device/account";
import type { PlannedPart } from "@/lib/shopping/week/foods";
import type { WeekKnown } from "@/lib/shopping/week/load";
import type { WeekProposal } from "@/lib/shopping/week/plan";
import { PLAN_PORTS, type PlanPorts } from "@/lib/shopping/week/save-plan";

/** The foods to buy, and whether main foods come back less often. */
export type PlanCounts = { before: number; after: number; varied: boolean };
type For = { of: WeekKnown; days: number };
type State = { kind: "idle" } | ({ kind: "looking" | "same" } & For) | ({ kind: "proposal"; proposal: WeekProposal } & For)
  | { kind: "saved"; undo: SlotUndoState[]; counts: PlanCounts } | { kind: "undone"; note: string | null };
export type PlanWeekState = { kind: "idle" | "looking" | "same" } | { kind: "proposal"; proposal: WeekProposal; counts: PlanCounts }
  | { kind: "saved"; counts: PlanCounts } | { kind: "undone"; note: string | null };
export type PlanWeekView = {
  state: PlanWeekState; problem: string | null; busy: boolean;
  look: () => void; keep: () => void; save: () => void; undo: () => void;
};
const IDLE: State = { kind: "idle" };

export function usePlanWeek({ account, known, days, busy, toBuy, run, onChanged, ports = PLAN_PORTS }: {
  account: AccountHandle; known: WeekKnown | null; days: number; busy: boolean;
  /** How many foods these parts leave to buy, counted as the list counts them. */
  toBuy: (from: WeekKnown, parts: readonly PlannedPart[]) => number;
  /** The sheet's one save at a time. */
  run: (work: () => Promise<boolean>) => Promise<void>;
  /** The meals are other ones now: the foods have to be read again. */
  onChanged: () => void; ports?: PlanPorts;
}): PlanWeekView {
  const [held, setHeld] = useState<State>(IDLE), [problem, setProblem] = useState<string | null>(null), asked = useRef(0), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // An answer or an error for other foods or days comes too late to say anything.
  useEffect(() => { asked.current += 1; }, [known, days]);
  // An answer is for the foods, the rules and the days it was asked under. For any others it is not shown.
  const stale = "of" in held && (held.of !== known || held.days !== days);
  const state: PlanWeekState = stale ? { kind: "idle" } : held.kind === "proposal"
    ? { kind: "proposal", proposal: held.proposal, counts: { before: toBuy(held.of, held.proposal.before), after: toBuy(held.of, held.proposal.after),
      varied: held.proposal.repeats.after < held.proposal.repeats.before } }
    : held;

  const look = () => {
    if (!known || busy) return;
    const mine = ++asked.current, live = () => mounted.current && asked.current === mine;
    setProblem(null); setHeld({ kind: "looking", of: known, days });
    known.propose(days).then((proposal) => {
      if (live()) setHeld(proposal?.meals.length ? { kind: "proposal", proposal, of: known, days } : { kind: "same", of: known, days });
    }, (cause) => { if (live()) { setHeld(IDLE); setProblem(errMsg(cause, "Your week could not be planned. Try again.")); onChanged(); } });
  };
  /** A write that did not work says so here, beside its button. The foods are read again: some meals may be other ones. */
  const write = (work: () => Promise<State>, failed: string) => void run(async () => {
    setProblem(null);
    try { const next = await work(); if (mounted.current) setHeld(next); } catch (cause) {
      if (!mounted.current) return false;
      setHeld((now) => (now.kind === "proposal" ? IDLE : now)); setProblem(errMsg(cause, failed)); onChanged();
      return false;
    }
    if (mounted.current) onChanged();
    return true;
  });
  return {
    state, problem, busy, look,
    keep: () => { setProblem(null); setHeld(IDLE); },
    save: () => {
      if (state.kind !== "proposal") return;
      const { proposal, counts } = state;
      write(async () => ({ kind: "saved", undo: await ports.save(account, proposal), counts }), "Your week did not save. Try again.");
    },
    undo: () => {
      if (held.kind !== "saved") return;
      const { undo } = held;
      write(async () => ({ kind: "undone", note: await ports.undo(account, undo) }), "Undo did not work. Try again.");
    },
  };
}
