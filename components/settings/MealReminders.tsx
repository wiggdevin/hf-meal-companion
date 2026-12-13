"use client";

import AutoHeight from "@/components/ui/AutoHeight";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { APP_NAME } from "@/lib/brand";
import { resolveSlotTimes } from "@/lib/plan";
import { clock12 } from "@/lib/recipes-hub/put-in-meal";
import type { Settings } from "@/lib/types";
import { CAPTION, ROW_TITLE, ROW_VALUE } from "./settings-styles";
import { useHasMealReminders, useMealReminders } from "./use-meal-reminders";

type Plan = Pick<Settings, "shiftMinutes" | "slotTimes" | "mealsPerDay" | "activeTargetProfile">;

/**
 * iPhone reminders, a row of the meal-times card inside the iPhone app only (JA-008). The times are
 * the calendar file's (`lib/ics.ts`); "On", the times and the zone shown are what iOS answered.
 */
export default function MealReminders({ plan }: { plan: Plan }) {
  return useHasMealReminders() ? <ReminderRow plan={plan} /> : null;
}

function ReminderRow({ plan }: { plan: Plan }) {
  const meals = resolveSlotTimes("rest", plan).map(({ time }, index) => ({ number: index + 1, time }));
  const { answer, on, tapped, silent, turnOn, turnOff } = useMealReminders(meals);

  const denied = answer?.permission === "denied";
  const failed = answer !== null && !answer.ok && !denied && tapped === null ? answer.action : null;
  /** The message failed and iOS still holds some: never "off" and never "none were set". */
  const left = answer !== null && !answer.ok && tapped === null ? answer.pending : 0;
  const still = `${left === 1 ? "1 reminder is" : `${left} reminders are`} still on this iPhone.`;
  const status = silent ? "Not known."
    : tapped !== null || answer === null ? "Waiting for your iPhone…"
    : denied ? `${left > 0 ? still : "Off."} Your iPhone does not let this app show reminders.`
    : left > 0 ? still
    : failed === "get" ? "Not known."
    : on ? `On, every day. Time zone: ${answer.zone}.`
    : "Off. Get a reminder on this iPhone at each meal time. It names the meal only.";

  return (
    <div role="group" aria-labelledby="iphone-reminders-label" className="border-t border-hairline pt-4">
      <AutoHeight>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <h3 id="iphone-reminders-label" className={`m-0 ${ROW_TITLE}`}>iPhone reminders</h3>
            {answer !== null && (
              <Button variant="secondary" size="sm" status={tapped === null ? "idle" : "pending"}
                onClick={on || left > 0 ? turnOff : turnOn}>
                {on || left > 0 ? "Turn off" : denied ? "Try again" : "Turn on"}
              </Button>
            )}
          </div>
          <p role="status" className={`m-0 break-words ${CAPTION}`}>{status}</p>
          {answer !== null && on && tapped === null && (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {answer.meals.map(({ number, time }) => (
                <li key={number} className={`flex justify-between gap-3 ${ROW_VALUE}`}>
                  <span>{`Meal ${number}`}</span><span>{clock12(time)}</span>
                </li>
              ))}
            </ul>
          )}
          {denied && tapped === null && (
            <Notice tone="attention" title="Allow notifications first">
              {`In iOS Settings, open Notifications, then ${APP_NAME}, and turn on Allow Notifications. Then come back here.`}
            </Notice>
          )}
          {silent ? (
            <Notice tone="error" title="Your iPhone did not answer">
              Nothing is confirmed. Try again, or close the app and look here again.
            </Notice>
          ) : left > 0 && !denied ? (
            <Notice tone="error" title="Reminders are still on"
              action={failed === "set" ? { label: "Try again", onClick: turnOn } : undefined}>
              {failed === "set" ? "Your iPhone did not take all the new times. Turn the reminders off, or try again."
                : failed === "clear" ? "Your iPhone did not turn them all off. Try again."
                : "Their times cannot be shown. Close the app and open it again, or turn them off."}
            </Notice>
          ) : failed === "get" ? (
            <Notice tone="error" title="Couldn’t check your reminders">Close the app, open it and look here again.</Notice>
          ) : failed === "set" && (
            <Notice tone="error" title="No reminders were set">Your iPhone did not accept them. Try again.</Notice>
          )}
        </div>
      </AutoHeight>
    </div>
  );
}
