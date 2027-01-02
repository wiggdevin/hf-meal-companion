"use client";

import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import type { ResolvedDay, RuleMark as Mark, SlotId, Store } from "@/lib/types";
import type { TodayBodyState } from "@/lib/health/today-card";
import type { TodayLive } from "@/lib/today/resolve-inputs";
import type { WaterRead } from "@/lib/water-client";
import PageTitle from "@/components/ui/PageTitle";
import HeaderAvatar from "@/components/HeaderAvatar";
import { formatCount } from "@/lib/plan/ingredient-step";
import { SlotRuleMarkLine } from "@/components/SlotRuleMarks";
import RuleMark from "@/components/ui/RuleMark";
import GeneratedMeal from "./MealPanel";
import AskDash from "./AskDash";
import { restoreDialogFocus, tapFeedback } from "./phone-motion";
import { mealsAhead, nextMeal } from "@/lib/today/board";
import { plannedRuleMark } from "@/lib/rule-mark";
import { dayHasPartialNutrition } from "@/lib/resolve";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { resolveStripDay } from "@/lib/today/resolve-strip-day";
import { loggedMeals } from "@/lib/today/jados";
import { openSlotCard } from "@/lib/today/open-slot-card";
import { clock, useSettledMeal } from "@/components/today/overview/NextMealRow";
import { Icon, Kit, PassSheet } from "./Kit";
import Nutrition from "./Nutrition";
import { useNights } from "@/components/training/useNights";
import Score, { useTraining } from "./Score";

const Widgets = dynamic(() => import("./Widgets"));
const TrainRow = dynamic(() => import("./TrainRow"), { ssr: false });
type Section = "More" | "Meal details" | "Meals logged" | "Daily score" | "Share" | "Live widgets";
type Props = {
  day: ResolvedDay; store: Store; live: TodayLive; today: string; minutes: number | null;
  health: TodayBodyState; bodyEnabled: boolean; water?: WaterRead;
  title: string; eyebrow: string; onToday?: () => void; needsTargets?: boolean; hold?: Mark | null;
  onLogMeal: (slot: SlotId) => void; logMealControl?: (slot: SlotId) => ButtonHTMLAttributes<HTMLButtonElement>;
  logButton: (wide: boolean) => ReactNode;
  onScan?: () => void; onEntry: (id: string) => void; onDate: (date: string) => void; onWater: () => void;
};
const n = (v: number) => Math.round(v).toLocaleString("en-US");
const MORE_ITEMS = [
  ["scan", "Scan", "scan"], ["cook", "Cook", "cook"], ["details", "Meal details", "foods"],
  ["logged", "Meals logged", "history"], ["water", "Log water", "water"],
  ["settings", "Calendar and day settings", "settings"], ["week", "Week", "week"],
  ["score", "Daily score", "heart"], ["widgets", "Live widgets", "bell"], ["share", "Share", "send"],
] as const;

function MealRows({ day, store, live, onEntry, onDate, today, onLeave }: Props & { onLeave: () => void }) {
  const prev = shiftCalendarDay(day.date, -1);
  const groups = [{ date: day.date, items: loggedMeals(day) }];
  if (store.days[prev]) groups.push({ date: prev, items: loggedMeals(resolveStripDay(store, prev, live)) });
  return <div className="mealList light">
    {groups.map(({ date, items }, i) => items.length > 0 && <section key={date}>
      <small>{day.date === today ? (i ? "Yesterday" : "Today") : date}</small>
      {items.map((meal, j) => <button type="button" key={meal.key} onClick={() => {
        onLeave();
        if (i) onDate(date); else if (meal.slot) openSlotCard(meal.slot); else if (meal.entry) onEntry(meal.entry);
      }}>
        <span className="foodIcon"><Icon name={["foods", "cook", "fire"][j % 3]} size={18} /></span>
        <span><b>{meal.name}</b>{meal.time && <small>
          {new Date(meal.time).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</small>}</span>
        <b>{meal.partial && "≥"}{n(meal.kcal)} kcal</b>
      </button>)}
    </section>)}
    {!groups[0].items.length && <small>No meals logged for this day.</small>}
  </div>;
}

/** With an empty place in the plan the day is not done, however many meals are logged. */
function noMealAhead({ date, slots }: ResolvedDay, today: string): string {
  if (!slots.some((s) => s.meal)) return "Nothing planned yet";
  if (mealsAhead(slots, null) === "done") return "Every planned meal is logged";
  return date < today ? "No other meal was planned" : "No other meal is planned";
}

export default function Today(props: Props) {
  const { day, health, bodyEnabled, water, logButton, onScan, onWater, needsTargets, onLogMeal } = props;
  const training = useTraining(day.date, bodyEnabled), sleep = useNights(day.date, bodyEnabled)(day.date) ?? null;
  const next = nextMeal(day.slots, props.minutes, props.hold);
  const planned = next && day.slots.find((s) => s.slot === next.slot);
  const partial = dayHasPartialNutrition(day);
  const left = day.targets ? Math.round(day.targets.kcal - day.consumed.kcal) : null;
  const panel = useRef<HTMLDialogElement>(null), returnFocus = useRef<HTMLElement | null>(null);
  const sheetTitleId = useId();
  const [section, setSection] = useState<Section | null>(null), [copied, setCopied] = useState("");
  const show = (title: Section) => {
    if (!panel.current?.open && document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
      returnFocus.current = document.activeElement;
    }
    setCopied(""); tapFeedback("select"); setSection(title);
  };
  useEffect(() => {
    if (!section) return;
    if (!panel.current?.open) panel.current?.showModal();
    else panel.current.querySelector("button")?.focus();
  }, [section]);
  const closeForHandoff = () => { returnFocus.current = null; panel.current?.close(); };
  const leaveFor = (fn: () => void) => { closeForHandoff(); fn(); };
  const openDayControls = () => {
    closeForHandoff();
    const el = document.querySelector<HTMLDetailsElement>("#day-controls");
    if (!el) return;
    el.open = true; el.scrollIntoView({ block: "start" }); el.querySelector("summary")?.focus({ preventScroll: true });
  };
  const openPlan = () => { if (!next) { openDayControls(); return; } closeForHandoff(); openSlotCard(next.slot); };
  const MORE_SECTION: Partial<Record<(typeof MORE_ITEMS)[number][0], Section>> = {
    details: "Meal details", logged: "Meals logged", score: "Daily score", widgets: "Live widgets", share: "Share",
  };
  const onMore = (id: (typeof MORE_ITEMS)[number][0]) => {
    if (id === "scan" && onScan) leaveFor(onScan);
    else if (id === "water") leaveFor(onWater);
    else if (id === "settings") openDayControls();
    else if (MORE_SECTION[id]) show(MORE_SECTION[id]);
  };
  const settled = useSettledMeal(next), primary = needsTargets ? "setup" : next ? "meal" : "log";
  const control = next && primary === "meal" ? props.logMealControl?.(next.slot) : undefined;
  const kcalText = `${partial ? "At least " : ""}${n(day.consumed.kcal)} kcal logged`;
  const text = `JADOS · ${day.date} · ${kcalText} · ${n(day.consumed.protein)} g protein`;

  return <Kit screen={`today ${section === "Meal details" ? "lower" : ""}`} className="today-surface">
    <div className="todayScroll">
      <PageTitle title={props.title} eyebrow={props.eyebrow} trailing={<>
        {props.onToday && <button type="button" onClick={props.onToday}><Icon name="back" size={16} />Back to today</button>}
        <HeaderAvatar />
      </>} />
      <AskDash title={next?.name ?? "Day plan"} flow="today" label="Ask Dash about tonight"
        guide={needsTargets ? "Tell me your goal and when you can train." : "What would you like to change today?"}
        context={next ? `${day.date} · ${clock(next.time)} · ${n(next.kcal)} kcal` : day.date} />
      <div className="nextMeal">
        <div><span>{next ? `Next · ${clock(next.time)}` : "Plan"}</span>
          <b>{next?.name ?? noMealAhead(day, props.today)}</b></div>
        <div className="balance"><small>{left == null ? "Calories logged" : left < 0 ? "Calories over" : "Calories left"}</small>
          <div>{partial && (left == null || left < 0) ? "≥" : partial ? "≤" : ""}{n(Math.abs(left ?? day.consumed.kcal))}</div></div>
      </div>
      <div className="todayPrimary">
        {primary === "setup" && <><Link href="/settings#goals">Set up your targets</Link>
          <p>You have no calorie or macro targets yet. You can still log what you eat.</p></>}
        {primary === "meal" && <>
          <button type="button" {...control} onClick={() => { if (next && settled()) onLogMeal(next.slot); }}
            aria-describedby={next!.mark ? "next-meal-mark" : undefined}>
            {!next!.mark && <Icon name="check" size={18} />}<span>{next!.mark ? "Review" : "Log"} {next!.name}</span></button>
          {next!.mark && <div id="next-meal-mark" className="mealMark"><RuleMark mark={next!.mark} /></div>}</>}
        {primary === "log" && logButton(true)}
      </div>
      {day.date === props.today && <TrainRow date={day.date} training={training} />}
      <div className="roundActions">
        {primary !== "log" ? logButton(false) : onScan && <button type="button" onClick={onScan}>
          <span><Icon name="scan" size={21} /></span>Scan</button>}
        <button type="button" aria-haspopup="dialog" aria-expanded={section !== null} onClick={() => show("More")}>
          <span><Icon name="dots" size={21} /></span>More</button>
      </div>
      <Score row={health.row} sleep={sleep} minutes={training?.minutes} protein={day.consumed.protein} partial={partial} />
      {day.date===props.today && !!training?.workouts.length && !!training.minutes &&
        <Link className="guide-win" href="/community">You logged {training.minutes} minutes of movement today.
          <small>Celebrate in Community · Choose what to share</small></Link>}
      <nav className="guide-links" aria-label="My plan">
        <Link href="/routine">My routine</Link><Link href="/week">Schedule</Link><Link href="/body">Recovery</Link>
      </nav>
      <Nutrition day={day} live={props.live} store={props.store} water={water} />
    </div>
    <PassSheet dialogRef={panel} title={section} titleId={sheetTitleId} ariaLabel="Day details"
      sheetClass={section === "Live widgets" ? "widget-sheet" : ""}
      onClose={() => { setSection(null); const t = returnFocus.current; returnFocus.current = null; restoreDialogFocus(panel, t); }}>
      {section === "More" && MORE_ITEMS.map(([id, label, icon]) => {
        if (id === "scan" && !onScan) return null;
        if (id === "cook") return <Link key={id} className="row" href="/foods#recipes">{label} <Icon name={icon} /></Link>;
        if (id === "week") return <Link key={id} className="row"
          href={day.date === props.today ? "/week" : `/week?d=${day.date}`}>{label} <Icon name={icon} /></Link>;
        return <button key={id} className="row" type="button" onClick={() => onMore(id)}>{label} <Icon name={icon} /></button>;
      })}
      {section === "Meals logged" && <MealRows {...props} onLeave={closeForHandoff} />}
      {section === "Meal details" && <>
        {next && planned ? <>
          <SlotRuleMarkLine mark={next.mark ?? null} />
          <GeneratedMeal heading="h3" node={{ type: "meal", view: "plate", name: next.name,
            eyebrow: `${day.date} · ${clock(next.time)}`, ...planned.macros,
            items: planned.ruleMark === null && !plannedRuleMark(planned)
              ? planned.components.map((c) => `${formatCount(c.qty)} ${c.unit} ${c.name}`) : undefined }} />
        </> : <><h3>Day plan</h3><div className="row">{day.date}</div></>}
        <button className="primary" type="button" onClick={openPlan}>Open {next ? "meal" : "plan"}</button>
      </>}
      {section === "Share" && <>
        <p>{text}</p>
        <button type="button" className="primary" onClick={async () => {
          try {
            if (navigator.share) { await navigator.share({ text }); panel.current?.close(); }
            else { await navigator.clipboard.writeText(text); setCopied("Copied"); }
          } catch (e) { if ((e as Error).name !== "AbortError") setCopied("Select the text above to copy it."); }
        }}>Share summary</button>
        <p role="status" aria-live="polite" aria-atomic="true">{copied}</p>
      </>}
      {section === "Daily score" && <>
        <p>{health.row?.readiness_score == null ? "No readiness reading for this day."
          : "Readiness from your connected health source. Dots show available readings."}</p>
        {health.offline && <p>Showing saved readings while offline.</p>}
        <Link href="/body" className="primary">Activity and sleep</Link>
      </>}
      {section === "Live widgets" && <Widgets row={health.row} sleep={sleep} minutes={training?.minutes} water={water} next={next}
        protein={day.consumed.protein} partial={partial} onScore={() => show("Daily score")} onPlan={openPlan}
        onWater={() => leaveFor(onWater)} />}
    </PassSheet>
  </Kit>;
}
