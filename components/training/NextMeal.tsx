"use client";
import Link from "next/link";
import CardFrame from "@/components/ui/CardFrame";
import RuleMark from "@/components/ui/RuleMark";
import type { AccountHandle } from "@/lib/device/account";
import { clock12 } from "@/lib/recipes-hub/put-in-meal";
import { dayHasPartialNutrition } from "@/lib/resolve";
import { localIsoDate } from "@/lib/settings/date";
import { foodLeft } from "@/lib/training/day-brief";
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
  const { day, next } = food;
  const left = day.targets && foodLeft(day.targets, day.consumed, dayHasPartialNutrition(day));
  const words = next?.name ?? (day.slots.some((s) => s.meal) ? "Every planned meal is logged" : "Nothing planned yet");
  return <CardFrame {...frame} title={next ? `Next meal, ${clock12(next.time)}` : "Next meal"}
    meta={left ? `${left.kcal} · ${left.protein}` : undefined}>
    <div className="flex items-center gap-3">
      <p className="m-0 min-w-0 flex-1 break-words text-body text-charcoal">{words}</p>
      <Link href="/" className="inline-flex min-h-11 shrink-0 items-center px-2 text-body text-charcoal underline">Open Today</Link>
    </div><RuleMark mark={next?.mark} />
  </CardFrame>;
}
