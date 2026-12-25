"use client";
import { useState, useSyncExternalStore } from "react";
import Notice from "@/components/ui/Notice";
import { currentAccountOrNull } from "@/lib/device/account";
import { parseProgramDoc } from "@/lib/training/active-program";
import { dropPlan, keptPlansNow, planName, subscribeKeptPlans, switchPlan, type RawPlan } from "@/lib/training/other-plan";
import { parseSchedule } from "@/lib/training/schedule";

const inUtc = (date: Date, options: Intl.DateTimeFormatOptions) => date.toLocaleDateString("en-US", { ...options, timeZone: "UTC" });
/** 0 is Monday, as in the program. */
const weekday = (day: number) => inUtc(new Date(Date.UTC(2024, 0, 1 + day)), { weekday: "short" });
/** "“Strength Foundation” (Mon, Wed, Fri from Mar 10)": the same program can be on other days on the other phone. */
function describe(raw: RawPlan): string | null {
  const program = parseProgramDoc(raw.program), week = parseSchedule(raw.week), start = program?.schedule.start ?? week?.start;
  if (!start) return null;
  const days = program ? [...new Set(program.days.map((d) => d.weekday))].sort((a, b) => a - b).map(weekday).join(", ") : `${week!.count} days a week`;
  return `“${planName(raw) ?? "Training"}” (${days} from ${inUtc(new Date(`${start}T12:00:00Z`), { month: "short", day: "numeric" })})`;
}

/** Shown on Train after two phones had different training plans, until the person picks one. */
export default function OtherPlan() {
  const now = useSyncExternalStore(subscribeKeptPlans, keptPlansNow, () => null), [failed, setFailed] = useState(false);
  const h = currentAccountOrNull();
  if (!h || now === null) return null;
  const [kept, inUse] = JSON.parse(now) as [RawPlan, RawPlan], mine = describe(inUse);
  return <Notice tone="attention" title="Your phones had different training plans" onDismiss={() => dropPlan(h, kept)}
    action={{ label: "Use the other plan", onClick: () => setFailed(!switchPlan(h, kept)) }}>
    {failed ? "There is no space left on this phone, so nothing changed. " : ""}{mine ? `${mine} is in use.` : "No plan is in use."} {describe(kept)} is kept here. Close this to remove it.</Notice>;
}
