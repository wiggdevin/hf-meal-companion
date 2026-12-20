"use client";

import type { ReactNode } from "react";
import { buttonClasses } from "@/components/ui/Button";
import { balance } from "@/components/today/LiveWidgetPanels";
import { formatMacro } from "@/components/nutrition/spec";
import { balanceBound, withBound } from "@/lib/nutrition-display";
import type { OverviewData } from "@/components/today/overview/types";
import styles from "@/components/today/DayCard.module.css";

function mealsPart({ next, planned, when }: Pick<OverviewData, "next" | "planned" | "when">): string | null {
  if (next) return when === "past" ? null : `Next ${next.time}`;
  if (planned === 0 || when === "future") return null;
  return planned === 1 ? "Meal eaten" : `All ${planned} meals eaten`;
}

export function kcalLine(data: Pick<OverviewData, "consumed" | "partial"> & { targets: NonNullable<OverviewData["targets"]> }): string {
  const { amount, over } = balance("kcal", data);
  return `${withBound(`${formatMacro(amount)} kcal`, balanceBound(data.partial, over))} ${over ? "over" : "left"}`;
}

/** Day card Calendar face: week strip plus calorie summary line or profile setup prompt. */
export default function CalendarFace({ calendar, data }: { calendar: ReactNode; data: OverviewData; active?: boolean }) {
  const meals = mealsPart(data);
  return <>
    {calendar}
    {data.targets ? <p className="m-0 border-t border-hairline px-5 pb-4 pt-3 text-body font-medium tabular-nums">
      <span className="text-charcoal">{kcalLine({ targets: data.targets, consumed: data.consumed, partial: data.partial })}</span>
      {meals && <span className="text-muted">{` · ${meals}`}</span>}
    </p> : <div className={styles.profile}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h3 className="m-0 text-[16px] font-medium text-charcoal">Finish your profile</h3>
        <p className="m-0 text-caption text-muted">Add your details to get daily targets.</p>
      </div>
      <a href="/settings" className={buttonClasses({ variant: "primary", className: "shrink-0" })}>Set up</a>
    </div>}
  </>;
}
