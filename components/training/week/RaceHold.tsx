"use client";
import { useEffect, useMemo } from "react";
import Notice from "@/components/ui/Notice";
import { isAccountClosing, isCurrent, type AccountHandle } from "@/lib/device/account";
import { writeAccountItem } from "@/lib/device/account-storage";
import { PROGRAM_CHANGED, PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import type { ProgramDoc } from "@/lib/training/program-builder";
import { heldText, holdRace, keepRace } from "@/lib/training/race-plan";
import type { Calendar } from "@/lib/training/week-calendar";

function save(h: AccountHandle, doc: ProgramDoc): void {
  if (isCurrent(h) && !isAccountClosing() && writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc))) window.dispatchEvent(new Event(PROGRAM_CHANGED));
}
/** Holds a race plan back after a week that was not run, says why, and lets the person keep the plan as it was. */
export default function RaceHold({ h, c }: { h: AccountHandle; c: Calendar }) {
  const next = useMemo(() => holdRace(c), [c]), doc = c.program!, said = heldText(doc, c.today, c.distanceUnit);
  useEffect(() => { if (next) save(h, next); }, [h, next]);
  return said && <Notice tone="info" title={said.title} action={{ label: "Keep my plan", onClick: () => save(h, keepRace(doc, { week: doc.race!.held!.week })) }}>{said.text}</Notice>;
}
