"use client";

import { useEffect, useMemo } from "react";
import CardFrame from "@/components/ui/CardFrame";
import RuleMark from "@/components/ui/RuleMark";
import { useAcceptedRecipes } from "@/components/today/useAcceptedRecipes";
import { onAccountGone } from "@/lib/device/account";
import { shiftCalendarDate } from "@/lib/dates/range";
import { useRecipeAccess } from "@/lib/recipe-access-client";
import { plannedRuleMark, RULES_UNCHECKED } from "@/lib/rule-mark";
import { resolveStripDay } from "@/lib/today/resolve-strip-day";
import type { Store } from "@/lib/types";

type Props = {
  store: Store | null; weekDates: string[]; today: string;
  eligible: { state: "loading" | "ready" | "failed"; ids?: ReadonlySet<string> };
};

const dayLabel = (date: string, today: string) => date === today ? "Today"
  : date === shiftCalendarDate(today, 1) ? "Tomorrow"
  : new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { weekday: "long" });

/** The planned, uneaten meals from today to Sunday, named the way Today names them. */
export default function ComingMeals({ store, weekDates, today, eligible }: Props) {
  const past = weekDates[6] < today;
  // The loader reads three days each side, so the Thursday covers Monday to Sunday.
  const centre = weekDates[3];
  const access = useRecipeAccess();
  const { accepted, acceptedError, clearAccepted } = useAcceptedRecipes(centre, access.enabled && !past);
  useEffect(() => onAccountGone(() => clearAccepted()), [clearAccepted]);
  // Held as the whole answer: the loader re-issues it, with the same rows, when the rules move.
  const held = accepted?.date === centre ? accepted : null;
  const ready = !past && store !== null && eligible.state === "ready" && !access.loading;
  const waiting = !ready || (access.enabled && !held);

  const days = useMemo(() => {
    if (waiting || !store) return [];
    // Unconfirmed rules hold every meal that carries no mark of its own, as on Today.
    const hold = store.settings.ruleReviewReady === true ? null : RULES_UNCHECKED;
    return weekDates.filter((date) => date >= today).flatMap((date) => {
      const day = resolveStripDay(store, date, {
        eligibleFoodIds: eligible.ids, accepted: held ? { date, rows: held.rows } : null, recipeAccessEnabled: access.enabled,
        ruleReviewReady: store.settings.ruleReviewReady === true,
      });
      const meals = day.slots.flatMap((slot) => slot.meal && !slot.eaten
        ? [{ slot: slot.slot, label: slot.label, name: slot.meal.name, mark: plannedRuleMark(slot) ?? hold }] : []);
      return meals.length ? [{ date, meals }] : [];
    });
  }, [waiting, store, weekDates, today, eligible.ids, held, access.enabled]);

  // Without the accepted recipes a name could be wrong, so say so and name nothing.
  if (ready && access.enabled && !held && acceptedError) {
    return <p role="status" className="m-0 px-1 text-tiny font-normal text-muted">{acceptedError}</p>;
  }
  if (!days.length) return null;
  return (
    <CardFrame as="section" size="sm" title="What's coming">
      <ul className="m-0 flex list-none flex-col divide-y divide-fog p-0">
        {days.map(({ date, meals }) => (
          <li key={date}>
            <a href={`/?d=${date}`} className="tap flex min-w-0 flex-col gap-1 py-2">
              <span className="text-caption font-semibold text-charcoal">{dayLabel(date, today)}</span>
              {meals.map((meal) => (
                <span key={meal.slot} className="flex min-w-0 flex-col gap-1">
                  <span className="break-words text-caption text-graphite">
                    <span className="text-muted">{meal.label}: </span>{meal.name}
                  </span>
                  <RuleMark mark={meal.mark} />
                </span>
              ))}
            </a>
          </li>
        ))}
      </ul>
    </CardFrame>
  );
}
