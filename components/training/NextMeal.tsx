"use client";
import Link from "next/link";
import { buttonClasses } from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import RuleMark from "@/components/ui/RuleMark";
import type { AccountHandle } from "@/lib/device/account";
import { clock12 } from "@/lib/recipes-hub/put-in-meal";
import { dayHasPartialNutrition } from "@/lib/resolve";
import { localIsoDate } from "@/lib/settings/date";
import { foodLeft, mealsAhead, minutesUntil } from "@/lib/training/day-brief";
import { hasTargets, useDayNow, useFoodToday, type DayNow } from "./useFoodToday";

/** After a session finished today: the next planned meal, checked against the person's rules, and the food left. */
export default function NextMealRow({ h, endedAt }: { h: AccountHandle; endedAt: string | null }) {
  const { day } = useDayNow();
  if (endedAt === null || localIsoDate(new Date(endedAt)) !== day.today || !hasTargets(day)) return null;
  return <NextMealBody h={h} now={day} />;
}
function NextMealBody({ h, now }: { h: AccountHandle; now: DayNow }) {
  const food = useFoodToday(h, now);
  const frame = { as: "section", size: "sm", "aria-label": "Next meal" } as const;
  if (!food) return <CardFrame {...frame} title="Next meal" meta="Checking your plan" />;
  const { day, next, checking } = food;
  const left = day.targets && foodLeft(day.targets, day.consumed, dayHasPartialNutrition(day));
  // A meal the rules have not cleared is not named: the mark says why, and Today is where it is settled.
  const words = checking ? "Checking your plan" : next ? (next.mark ? "Check this meal before you eat it" : next.name)
    : mealsAhead(day.slots, next) === "done" ? "Every planned meal is logged" : "No other meal is planned yet";
  const title = !next || checking ? "Next meal" : minutesUntil(next.time, now.minutes) < 0 ? `Planned for ${clock12(next.time)}` : `Next meal, ${clock12(next.time)}`;
  return <CardFrame {...frame} title={title}
    meta={left ? `${left.kcal} · ${left.protein}` : undefined}>
    <div className="flex items-center gap-3">
      <p className="m-0 min-w-0 flex-1 break-words text-body text-charcoal">{words}</p>
      <Link href="/" className={buttonClasses({ variant: next && !checking ? "primary" : "secondary" })}>Open Today</Link>
    </div><RuleMark mark={checking ? null : next?.mark} />
  </CardFrame>;
}
