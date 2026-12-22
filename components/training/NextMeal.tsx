"use client";
import Link from "next/link";
import { buttonClasses } from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import RuleMark from "@/components/ui/RuleMark";
import type { AccountHandle } from "@/lib/device/account";
import { clock12 } from "@/lib/recipes-hub/put-in-meal";
import { dayHasPartialNutrition } from "@/lib/resolve";
import { localIsoDate } from "@/lib/settings/date";
import { adjustmentNote, foodLeft, mealsAhead, minutesUntil, SHORT_NIGHT_MIN, sleepText } from "@/lib/training/day-brief";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import { hasTargets, useDayNow, useFoodToday, useRecovery, type DayNow } from "./useFoodToday";

/** After a session finished today: the next planned meal, checked against the person's rules, the food left, and a short night. */
export default function NextMealRow({ h, held }: { h: AccountHandle; held: LocalTrainingSession }) {
  const { day } = useDayNow(); const { endedAt } = held.session;
  if (endedAt === null || localIsoDate(new Date(endedAt)) !== day.today || !hasTargets(day)) return null;
  return <NextMealBody h={h} now={day} held={held} />;
}
function NextMealBody({ h, now, held }: { h: AccountHandle; now: DayNow; held: LocalTrainingSession }) {
  const food = useFoodToday(h, now); const synced = held.sync === "synced";
  // Asked again once the session, or a correction of it, has reached the account.
  const { sleep, dynamic } = useRecovery(h, now.today, `${now.pass}|${synced}|${held.session.detailsRev}`);
  const frame = { as: "section", size: "sm", "aria-label": "Next meal" } as const;
  if (!food) return <CardFrame {...frame} title="Next meal" meta="Checking your plan" />;
  const { day, next, checking } = food;
  const partial = dayHasPartialNutrition(day);
  const left = day.targets && foodLeft(day.targets, day.consumed, partial);
  const moved = synced && day.targets ? adjustmentNote(dynamic, day.targets, day.consumed, partial) : null;
  // A meal the rules have not cleared is not named: the mark says why, and Today is where it is settled.
  const words = checking ? "Checking your plan" : next ? (next.mark ? "Check this meal before you eat it" : next.name)
    : mealsAhead(day.slots, next) === "done" ? "Every planned meal is logged" : "Your next meal isn't planned yet";
  const title = !next || checking ? "Next meal" : minutesUntil(next.time, now.minutes) < 0 ? `Planned for ${clock12(next.time)}` : `Next meal, ${clock12(next.time)}`;
  return <CardFrame {...frame} title={title}
    meta={left ? `${left.kcal} · ${left.protein}` : undefined}>
    <div className="flex items-center gap-3">
      <p className="m-0 min-w-0 flex-1 break-words text-body text-charcoal">{words}</p>
      <Link href="/" className={buttonClasses({ variant: next && !checking ? "primary" : "secondary" })}>Open Today</Link>
    </div><RuleMark mark={checking ? null : next?.mark} />
    {moved && <p className="m-0 text-caption text-muted">{moved}</p>}
    {sleep !== null && sleep < SHORT_NIGHT_MIN && <p className="m-0 text-caption text-muted">{`You slept ${sleepText(sleep)} last night. An early night will help you recover.`}</p>}
  </CardFrame>;
}
