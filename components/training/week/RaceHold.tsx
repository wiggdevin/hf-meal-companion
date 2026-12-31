"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Notice from "@/components/ui/Notice";
import type { AccountHandle } from "@/lib/device/account";
import { writeAccountItem } from "@/lib/device/account-storage";
import { PROGRAM_CHANGED, PROGRAM_DOC_KEY, readActiveProgram } from "@/lib/training/active-program";
import { NOT_STORED } from "@/lib/training/moves";
import type { ProgramDoc } from "@/lib/training/program-builder";
import { heldText, holdRace, keepRace } from "@/lib/training/race-plan";
import type { Calendar } from "@/lib/training/week-calendar";
import { focusAfter } from "../place";

/** Only while this phone still holds the plan that the change was made for. */
function save(h: AccountHandle, was: ProgramDoc, doc: ProgramDoc): boolean {
  if (JSON.stringify(readActiveProgram(h)) !== JSON.stringify(was) || !writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc))) return false;
  window.dispatchEvent(new Event(PROGRAM_CHANGED)); return true;
}
/** Holds a race plan back after a week that was not run, says why, and lets the person keep the plan as it was. */
export default function RaceHold({ h, c }: { h: AccountHandle; c: Calendar }) {
  const next = useMemo(() => holdRace(c), [c]), doc = c.program!, said = heldText(doc, c.today, c.distanceUnit);
  const [answer, setAnswer] = useState<"kept" | "full" | null>(null), told = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!next) return; let live = true;
    // Nobody asked for this change, so it waits until this phone has the plan of the account: it must never win over what the person did on another one.
    void import("@/lib/training/plan-sync").then((t) => t.syncTrainingPlan(h)).then((same) => { if (same && live) save(h, doc, next); }).catch(() => undefined);
    return () => { live = false; };
  }, [h, doc, next]);
  useEffect(() => { if (answer === "kept") focusAfter(document.body, told.current); }, [answer]);
  const keep = () => {
    const now = readActiveProgram(h), held = now?.race?.held; if (now && held?.before) setAnswer(save(h, now, keepRace(now, { week: held.week })) ? "kept" : "full");
  };
  return said ? <Notice tone="info" title={said.title} action={{ label: "Keep my plan", onClick: keep }}>{answer === "full" ? `${NOT_STORED} ` : ""}{said.text}</Notice>
    : answer === "kept" && <p ref={told} tabIndex={-1} role="status" className="m-0 text-caption text-muted outline-none">Your plan is as it was.</p>;
}
