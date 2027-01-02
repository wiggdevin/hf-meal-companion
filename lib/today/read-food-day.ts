"use client";
import { accountFetch, accountJson, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { fetchDaily } from "@/lib/health-client";
import { recoveryWeek } from "@/lib/health/recovery-week";
import { readRoutine } from "@/lib/health-week/client";
import { combineNights } from "@/lib/health/combine-nights";
import { foodDay } from "@/lib/today/food-day";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { parseProgramDoc } from "@/lib/training/active-program";
import { parseSchedule } from "@/lib/training/schedule";

async function planFor(h: AccountHandle) {
  const res = await accountFetch(h, "/api/training/plan", { cache: "no-store" });
  if (!res.ok) throw new Error();
  const { plan } = await accountJson<{ plan: { program: object | null; week: object | null; unreadable?: true } | null }>(h, res);
  const program = parseProgramDoc(JSON.stringify(plan?.program ?? null)), week = parseSchedule(JSON.stringify(plan?.week ?? null));
  if (plan?.unreadable || (plan?.program && !program) || (plan?.week && !week)) throw new Error();
  return { program, week };
}

export async function readFoodDay(h: AccountHandle, date: string, today: string) {
  assertCurrent(h);
  const [routine, plan, daily] = await Promise.all([
    readRoutine(h).catch(() => null), planFor(h).catch(() => null),
    date === today ? fetchDaily(h, shiftCalendarDay(date, -29), date, { cache: false, recovery: true }).catch(() => null) : null,
  ]);
  assertCurrent(h);
  const saved = routine?.snapshot ?? null;
  const recovery = date === today ? recoveryWeek(combineNights(daily?.response?.days ?? [], saved?.nights ?? []), date) : null;
  const day = foodDay(date, saved, plan?.program ?? null, plan?.week ?? null);
  const reliable = !!routine && !!plan;
  return {
    ...day, reliable, records: saved?.records.length ?? 0,
    trainingDays: reliable ? day.trainingDays : null,
    recovery: recovery && (recovery.status === "ease" || recovery.status === "hold") ? recovery.summary : null,
    ease: recovery?.status === "ease",
    expected: reliable || day.mode === "rest" ? day.expected : null,
  };
}
