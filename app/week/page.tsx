"use client";

import { useEffect, useMemo, useState } from "react";
import HeaderAvatar from "@/components/HeaderAvatar";
import PageTitle from "@/components/ui/PageTitle";
import CardFrame from "@/components/ui/CardFrame";
import ProteinChart from "@/components/jados/ProteinChart";
import { Kit } from "@/components/jados/Kit";
import WeekGrid from "@/components/week/WeekGrid";
import ComingMeals from "@/components/week/ComingMeals";
import ShareButton from "@/components/ShareButton";
import { dayHasPartialNutrition } from "@/lib/resolve";
import { computeWeekStats } from "@/lib/summary";
import { resolveStripDay } from "@/lib/today/resolve-strip-day";
import { mostRecentMonday, weekDateFromSearch, weekOffsetFor } from "@/lib/today/week-date";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { currentAccountOrNull } from "@/lib/device/account";
import { loadStore } from "@/lib/store";
import { localDateOf } from "@/lib/log-client";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { formatWeight, lbToKg, type WeightUnit } from "@/lib/health/units";
import type { Store } from "@/lib/types";
import { SYNCED_EVENT } from "@/lib/sync/client";

const CAPTION = "text-tiny font-normal text-muted";
const todayISO = () => localDateOf(new Date());
export const formatWeekWeight = (weightLb: number, unit: WeightUnit): string => formatWeight(lbToKg(weightLb), unit);

function StatCard({ title, value, caption, tone, share }: {
  title: string; value: string; caption: string; tone: "protein" | "calories"; share: number;
}) {
  const width = `${Math.round(Math.min(1, Math.max(0, share)) * 100)}%`;
  const background = `linear-gradient(90deg, var(--color-gauge-${tone}), var(--color-gauge-${tone}-end))`;
  return (
    <CardFrame size="sm" title={title}>
      <p className="m-0 text-heading font-light leading-none tabular-nums text-charcoal">{value}</p>
      <p className={`m-0 tabular-nums ${CAPTION}`}>{caption}</p>
      <span className="mt-2 block h-1 w-full overflow-hidden rounded-full bg-fog" aria-hidden="true">
        <span className="block h-full rounded-full" style={{ width, background }} />
      </span>
    </CardFrame>
  );
}

const Chevron = ({ back }: { back?: boolean }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"
    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d={back ? "m15 18-6-6 6-6" : "m9 18 6-6-6-6"} />
  </svg>
);

export default function WeekPage() {
  const [today, setToday] = useState(todayISO);
  const [weekOffset, setWeekOffset] = useState(0);
  const [returnDate, setReturnDate] = useState<string | null>(null);
  const [store, setStore] = useState<Store | null>(null);
  const [eligible, setEligible] = useState<{ state: "loading" | "ready" | "failed"; ids?: ReadonlySet<string> }>({
    state: "loading",
  });

  useEffect(() => {
    // Load store post-mount to avoid SSR hydration mismatch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStore(loadStore());
    const requested = weekDateFromSearch(window.location.search);
    if (requested) { setReturnDate(requested); setWeekOffset(weekOffsetFor(requested, todayISO())); }
    const roll = () => setToday(todayISO());
    const onVisible = () => { if (document.visibilityState === "visible") { roll(); setStore(loadStore()); } };
    const onSynced = () => setStore(loadStore());
    const interval = window.setInterval(roll, 60_000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener(SYNCED_EVENT, onSynced);
    return () => {
      window.clearInterval(interval); document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible); window.removeEventListener(SYNCED_EVENT, onSynced);
    };
  }, []);

  const storeLoaded = store !== null;
  useEffect(() => {
    if (!storeLoaded) return;
    const account = currentAccountOrNull();
    let live = true, latest = 0;
    const read = async () => {
      if (!account) { setEligible({ state: "failed" }); return; }
      const mine = ++latest;
      try {
        const ids = await loadEligibleLocalFoodIds(account, loadStore().foods);
        if (live && mine === latest && currentAccountOrNull()?.epoch === account.epoch) {
          setEligible({ state: "ready", ids });
        }
      } catch {
        if (live && mine === latest) setEligible((prev) => prev.state === "ready" ? prev : { state: "failed" });
      }
    };
    void read();
    const onSynced = () => { void read(); };
    window.addEventListener(SYNCED_EVENT, onSynced);
    return () => { live = false; window.removeEventListener(SYNCED_EVENT, onSynced); };
  }, [storeLoaded]);

  const weekStart = useMemo(() => addDays(mostRecentMonday(today), weekOffset * 7), [today, weekOffset]);
  const weekDates = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
  const weekDays = useMemo(() => store && eligible.state !== "loading"
    ? weekDates.map((date) => resolveStripDay(store, date, eligible.state === "ready"
      ? { eligibleFoodIds: eligible.ids, accepted: null, recipeAccessEnabled: false,
        ruleReviewReady: store.settings.ruleReviewReady === true }
      : undefined))
    : [], [store, weekDates, eligible]);
  const stats = useMemo(() => computeWeekStats(weekDays, today), [weekDays, today]);
  const weightUnit = store?.settings.weightUnit ?? "lb";
  const weekHasLoggedPastDay = weekDays.some((d) => d.date < today && (d.slots.some((s) => s.eaten) || d.extras.length > 0));
  const weekHasTargets = weekDays.some((day) => day.targets !== null);
  const showProtein = weekHasTargets && stats.proteinHitRate && weekHasLoggedPastDay;
  const showCalories = weekHasTargets && stats.calories && weekHasLoggedPastDay;

  function stepWeek(delta: number) {
    const nextOffset = weekOffset + delta;
    const nextStart = addDays(mostRecentMonday(today), nextOffset * 7);
    setWeekOffset(nextOffset);
    setReturnDate(nextOffset === 0 ? null : nextStart);
    try {
      const url = new URL(window.location.href);
      if (nextOffset === 0) url.searchParams.delete("d"); else url.searchParams.set("d", nextStart);
      url.searchParams.delete("date");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    } catch { /* navigation still works without history update */ }
  }

  return (
    <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-8">
      <header className="jados-week flex flex-col gap-2.5 px-1">
        <PageTitle title="Week" back={{ href: returnDate ? `/?d=${returnDate}` : "/", label: "Today" }} trailing={<HeaderAvatar />} />
        <div className="flex items-center justify-between gap-2">
          <button type="button" aria-label="Previous week" onClick={() => stepWeek(-1)}
            className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-graphite"><Chevron back /></button>
          <span className="truncate text-caption font-normal text-graphite">{stats.rangeLabel || "—"}</span>
          <button type="button" aria-label="Next week" onClick={() => stepWeek(1)}
            className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-graphite"><Chevron /></button>
        </div>
      </header>
      {!store || weekDays.length === 0
        ? <p role="status" className={`m-0 px-1 ${CAPTION}`}>Loading your week…</p>
        : <WeekGrid days={weekDays} stored={store.days} today={today} />}
      <ComingMeals store={store} weekDates={weekDates} today={today} eligible={eligible} />
      {weekDays.length === 7 && <Kit screen="coach">
        <ProteinChart week={weekDays.map((day) => ({
          date: day.date, label: "SMTWTFS"[new Date(day.date + "T12:00:00").getDay()],
          value: day.date > today || dayHasPartialNutrition(day) || (!day.extras.length && !day.slots.some((s) => s.eaten))
            ? null : Math.round(day.consumed.protein),
        }))} />
      </Kit>}
      <div className="grid grid-cols-2 gap-3">
        <StatCard title="Protein" tone="protein" value={showProtein ? `${stats.proteinHitRate!.pct}%` : "—"}
          caption={showProtein ? `hit-rate · ${stats.proteinHitRate!.met}/${stats.proteinHitRate!.total} days` : "hit-rate · nothing logged yet"}
          share={showProtein ? stats.proteinHitRate!.pct / 100 : 0} />
        <StatCard title="Calories" tone="calories" value={showCalories ? stats.calories!.avg.toLocaleString("en-US") : "—"}
          caption={showCalories ? `average · target ${stats.calories!.target.toLocaleString("en-US")}` : "average · fills in from tomorrow"}
          share={showCalories && stats.calories!.target > 0 ? stats.calories!.avg / stats.calories!.target : 0} />
      </div>
      {weekHasTargets && stats.overTargetDays.length > 0 && (
        <p className={`m-0 px-1 ${CAPTION}`}>Above calorie target: {stats.overTargetDays.join(", ")}</p>
      )}
      {(stats.gut || stats.weight) && (
        <div className="flex flex-wrap gap-2 px-1">
          {([
            stats.gut && `Gut: ${stats.gut.good} good · ${stats.gut.iffy} iffy · ${stats.gut.flare} flare`,
            stats.weight && `Weight: ${stats.weight.count === 1 ? formatWeekWeight(stats.weight.first, weightUnit)
              : `${formatWeekWeight(stats.weight.first, weightUnit)} → ${formatWeekWeight(stats.weight.last, weightUnit)}`}`,
          ].filter(Boolean) as string[]).map((text) => (
            <span key={text} className="pill inline-flex">
              <span className="pill-in flex items-center px-3.5 py-2 text-tiny font-normal text-graphite">{text}</span>
            </span>
          ))}
        </div>
      )}
      <ShareButton weekDays={weekDays} today={today} />
    </main>
  );
}
