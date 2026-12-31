import "server-only";
/** The meals and planned workouts of about two weeks as a calendar file, put together at each read from what the server holds.
 *  Only times, and names when the person allowed them: never calories, targets, health data or notes. A failed read is an error,
 *  because a calendar app takes a shorter answer for the truth and removes what is missing from it. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { APP_CALENDAR_NAME } from "@/lib/brand";
import type { TargetProfile } from "@/lib/api-types";
import { isIanaTimeZone } from "@/lib/health/contract";
import { escapeText, file as calendarFile, head, mealAlarm, mealWhen, utcDateTime } from "@/lib/ics";
import { isSkipped } from "@/lib/plan/skip-override";
import { scheduleFieldsFromRow } from "@/lib/plan-schedule";
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import { resolveDay } from "@/lib/resolve";
import { acceptedSelectionFromRow } from "@/lib/server/accepted-selections";
import { addIsoDays, resolveAccountDay } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { foodsFor } from "@/lib/server/day-context";
import { recipeAccessEnabled } from "@/lib/server/recipe-access";
import { readTrainingPlan } from "@/lib/server/training-plan";
import { defaultSettings } from "@/lib/store";
import { planDayFields, planDayProjectionSchema } from "@/lib/sync/plan-days-schema";
import { settingsWithTargetRevisions, targetRevisionFromProfile } from "@/lib/targets/revision";
import { parseProgramDoc, workoutOn } from "@/lib/training/active-program";
import { parseSchedule, plannedOn } from "@/lib/training/schedule";
import type { Store, StoredDay } from "@/lib/types";

/** Yesterday too: west of the time zone of the account it can still be that day. Then today and the 13 days after it. */
const DAYS_BACK = 1, DAYS = 15;
type Feed = { userId: string; names: boolean; /** Part of each event's id, so that two people can follow theirs in one calendar app. */ id: string };
type Answer = { data: unknown; error: { code?: string; message?: string } | null };
const rowsOf = async <T,>(query: PromiseLike<Answer>): Promise<T[]> => {
  const { data, error } = await query;
  if (error) throw new HttpError(503, "calendar_unavailable", "The calendar could not be put together.", { cause: error });
  return (data ?? []) as T[];
};

type SettingsRow = { time_zone: unknown; slot_times: unknown; shift_minutes: unknown; meals_per_day: number | null };
async function readStore(admin: SupabaseClient, { userId, names }: Feed, row: SettingsRow | undefined, dates: string[], today: string): Promise<Store> {
  const [from, to] = [dates[0], dates[dates.length - 1]];
  const [targets, days, recipes, foods] = await Promise.all([
    // Without a meal count of the person's own, their target decides how many meals a day has.
    rowsOf<TargetProfile>(admin.from("target_profiles").select("*").eq("user_id", userId).lte("effective_from", to)
      .order("effective_from", { ascending: false }).order("rev", { ascending: false }).limit(50)),
    rowsOf<{ local_date: string }>(admin.from("plan_days").select("local_date, day_type_override, floor_day, swaps, item_overrides, eaten_slots")
      .eq("user_id", userId).gte("local_date", from).lte("local_date", to)),
    recipeAccessEnabled(userId) ? rowsOf<object>(admin.from("recipe_plan_selections").select("*").eq("user_id", userId)
      .gte("local_date", from).lte("local_date", to).is("superseded_at", null).order("slot_id")) : [],
    // Only to keep a meal with a food on Avoid without its name.
    names ? foodsFor(admin, userId) : {},
  ]);
  const settings = settingsWithTargetRevisions({ ...defaultSettings(), ...scheduleFieldsFromRow(row), mealsPerDay: row?.meals_per_day ?? null },
    targets.map(targetRevisionFromProfile).filter((r) => r !== null), today);
  const saved = days.map((row): [string, StoredDay] => {
    const parsed = planDayProjectionSchema.safeParse(row);
    return [row.local_date, { date: row.local_date, ...(parsed.success ? planDayFields(parsed.data) : {}) }];
  });
  return withAcceptedRecipeSelections({ version: 1, firstOpenedAt: from, settings, days: Object.fromEntries(saved), foods }, recipes.map(acceptedSelectionFromRow));
}

/** A name can hold a line break or worse, and a line break ends a line of the file. */
const plain = (name: string) => escapeText(name.replace(/\p{Cc}+/gu, " ").trim());
const titled = (what: string, name: string | null) => (name ? `${what}: ${plain(name)}` : what);
const event = (uid: string, stamp: string, when: string[], summary: string, more: string[] = []) =>
  ["BEGIN:VEVENT", `UID:${uid}@meal-companion.local`, `DTSTAMP:${stamp}`, ...when, `SUMMARY:${summary}`, "TRANSP:TRANSPARENT", ...more, "END:VEVENT"];

export async function feedEvents(admin: SupabaseClient, feed: Feed, now: Date): Promise<string> {
  const [[row], plan] = await Promise.all([
    rowsOf<SettingsRow>(admin.from("user_settings").select("time_zone, slot_times, shift_minutes, meals_per_day").eq("user_id", feed.userId)),
    readTrainingPlan(admin, feed.userId),
  ]);
  const zone = row && isIanaTimeZone(row.time_zone) ? row.time_zone : null;
  const today = resolveAccountDay({ purpose: "calendar feed", storedZone: zone, now }).date;
  const dates = Array.from({ length: DAYS }, (_, n) => addIsoDays(today, n - DAYS_BACK)), stamp = utcDateTime(now);
  const store = await readStore(admin, feed, row, dates, today);
  const program = parseProgramDoc(JSON.stringify(plan?.program ?? null)), week = parseSchedule(JSON.stringify(plan?.week ?? null));

  const events = dates.flatMap((date) => {
    const midnight = new Date(`${date}T00:00:00Z`), compact = date.replaceAll("-", "");
    // No set of allowed foods is passed on, so `resolveDay` plans nothing: a meal without a saved plate has no name.
    const meals = resolveDay(store, date).slots.filter((s) => s.slot.startsWith("meal-") && !(s.meal === null && isSkipped(store.days[date]?.itemOverrides?.[s.slot])));
    // A plan says on which day a workout is, not when: it stands at the top of the day, and no alarm goes off at midnight.
    const workout = workoutOn(program, plannedOn(week, date), date);
    return [...meals.flatMap(({ slot, label, time, meal, components, ruleMark }) => {
      const named = feed.names && meal && components.length > 0 && meal.name !== label && ruleMark?.verdict !== "blocked";
      const summary = titled(label, named ? meal.name : null);
      return event(`${date}-${slot}-${feed.id}`, stamp, mealWhen(midnight, time), summary, mealAlarm(summary));
    }), ...(workout ? event(`${date}-workout-${feed.id}`, stamp, [`DTSTART;VALUE=DATE:${compact}`, `DTEND;VALUE=DATE:${addIsoDays(date, 1).replaceAll("-", "")}`],
      titled("Workout", feed.names ? workout.name : null)) : [])];
  });
  return calendarFile([...head("calendar-feed"), `X-WR-CALNAME:${APP_CALENDAR_NAME}`,
    // For a calendar that knows no time without a time zone, such as Google Calendar.
    ...(zone ? [`X-WR-TIMEZONE:${zone}`] : []), "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H", ...events]);
}
