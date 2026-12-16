"use client";

import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import type { ResolvedDay, RuleMark as Mark, SlotId, Store } from "@/lib/types";
import type { TodayBodyState } from "@/lib/health/today-card";
import type { TodayLive } from "@/lib/today/resolve-inputs";
import type { WaterRead } from "@/lib/water-client";
import { useAppearance } from "@/components/dash/use-appearance";
import { formatCount } from "@/lib/plan/ingredient-step";
import { SlotRuleMarkLine } from "@/components/SlotRuleMarks";
import RuleMark from "@/components/ui/RuleMark";
import GeneratedMeal from "./MealPanel";
import AskDash from "./AskDash";
import { dismissSheet, pullSheet, tapFeedback } from "./phone-motion";
import { nextMeal } from "@/lib/today/board";
import { plannedRuleMark } from "@/lib/rule-mark";
import { dayHasPartialNutrition } from "@/lib/resolve";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { resolveStripDay } from "@/lib/today/resolve-strip-day";
import { loggedMeals } from "@/lib/today/jados";
import { openSlotCard } from "@/lib/today/open-slot-card";
import { clock, useSettledMeal } from "@/components/today/overview/NextMealRow";
import { Art, Avatar, Icon, Kit, Wordmark } from "./Kit";
import Nutrition from "./Nutrition";
import Score, { useTraining } from "./Score";

const Widgets = dynamic(() => import("./Widgets"));

type Props = {
  day: ResolvedDay; store: Store; live: TodayLive; today: string; minutes: number | null;
  health: TodayBodyState; bodyEnabled: boolean; water?: WaterRead;
  /** The page's title for the viewed date, and the way back when it is not today. */
  title: string; eyebrow: string; onToday?: () => void;
  /** No target revision is in force for this account: setup is the one primary action. */
  needsTargets?: boolean;
  /** Why the next meal is reviewed before it is logged although nothing in it is marked: the rules are unchecked. */
  hold?: Mark | null;
  /** Marks the next planned meal eaten; the page opens its card instead while the food rules mark it. */
  onLogMeal: (slot: SlotId) => void;
  logMealControl?: (slot: SlotId) => ButtonHTMLAttributes<HTMLButtonElement>;
  /** The log sheet's opener, as the wide primary button or as a round one beside it. */
  logButton: (wide: boolean) => ReactNode;
  onScan?: () => void; onEntry: (id: string) => void;
  onDate: (date: string) => void; onWater: () => void;
};

type Section = "More" | "Meal details" | "Meals logged" | "Daily score" | "Share" | "Live widgets";

const n = (value: number) => Math.round(value).toLocaleString("en-US");

function MealRows({ day, store, live, onEntry, onDate, today, onLeave }: Props & { onLeave: () => void }) {
  const previous = shiftCalendarDay(day.date, -1);
  const groups = [{ date: day.date, items: loggedMeals(day) }];
  if (store.days[previous]) groups.push({ date: previous, items: loggedMeals(resolveStripDay(store, previous, live)) });
  return <div className="mealList light">
    {groups.map(({ date, items }, i) => items.length > 0 && <section key={date}>
      <small>{day.date === today ? (i ? "Yesterday" : "Today") : date}</small>
      {items.map((meal, j) =>
        <button type="button" key={meal.key} onClick={() => {
          onLeave();
          if (i) onDate(date);
          else if (meal.slot) openSlotCard(meal.slot);
          else if (meal.entry) onEntry(meal.entry);
        }}>
          <span className="foodIcon"><Icon name={["foods", "cook", "fire"][j % 3]} size={18} /></span>
          <span><b>{meal.name}</b>{meal.time && <small>{new Date(meal.time).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</small>}</span>
          <b>{meal.partial && "≥"}{n(meal.kcal)} kcal</b>
        </button>)}
    </section>)}
    {!groups[0].items.length && <small>No meals logged for this day.</small>}
  </div>;
}

export default function Today(props: Props) {
  const { day, health, bodyEnabled, water, logButton, onScan, onWater, needsTargets, onLogMeal } = props;
  const { look } = useAppearance();
  const minutes = useTraining(day.date, bodyEnabled);
  const next = nextMeal(day.slots, props.minutes, props.hold);
  const planned = next && day.slots.find(slot => slot.slot === next.slot);
  const partial = dayHasPartialNutrition(day);
  const left = day.targets ? Math.round(day.targets.kcal - day.consumed.kcal) : null;
  const calories = n(Math.abs(left ?? day.consumed.kcal));
  const panel = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const sheetTitleId = useId();
  const [section, setSection] = useState<Section | null>(null);
  const [copied, setCopied] = useState("");
  function show(title: Section) {
    if (!panel.current?.open && document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
      returnFocus.current = document.activeElement;
    }
    setCopied("");
    tapFeedback("select");
    setSection(title);
  }
  useEffect(() => {
    if (!section) return;
    if (!panel.current?.open) panel.current?.showModal();
    // The row that opened this view is gone with the old view: keep the keyboard in the sheet.
    else panel.current.querySelector("button")?.focus();
  }, [section]);
  function close() { panel.current?.close(); }
  function closeForHandoff() {
    returnFocus.current = null;
    panel.current?.close();
  }
  function handleDialogClose() {
    setSection(null);
    const target = returnFocus.current;
    returnFocus.current = null;
    const active = document.activeElement;
    const movedOutside = active instanceof HTMLElement && active !== document.body && !panel.current?.contains(active);
    if (!movedOutside && target?.isConnected) target.focus({ preventScroll: true });
  }
  const text = `JADOS · ${day.date} · ${partial ? "At least " : ""}${n(day.consumed.kcal)} kcal logged · ${n(day.consumed.protein)} g protein`;
  const openDayControls = () => {
    closeForHandoff();
    const controls = document.querySelector<HTMLDetailsElement>("#day-controls");
    if (!controls) return;
    controls.open = true;
    controls.scrollIntoView({ block: "start" });
    controls.querySelector("summary")?.focus({ preventScroll: true });
  };
  const openPlan = () => {
    if (!next) { openDayControls(); return; }
    closeForHandoff();
    openSlotCard(next.slot);
  };
  const leaveFor = (action: () => void) => { closeForHandoff(); action(); };
  // A tap this soon after the next meal changed was meant for the meal that just left.
  const settled = useSettledMeal(next);
  const logMeal = () => {
    if (next && settled()) onLogMeal(next.slot);
  };
  // One primary action: set the targets up, log the next planned meal, or log what was eaten.
  const primary = needsTargets ? "setup" : next ? "meal" : "log";
  const control = next && primary === "meal" ? props.logMealControl?.(next.slot) : undefined;
  return <Kit screen={`today ${section === "Meal details" ? "lower" : ""}`} className="today-surface">
    <div className="todayScroll">
      <div className="passArea">
        <div className="aura" aria-hidden="true" />
        <Link href="/settings" className="leftAvatar" aria-label="Profile"><Avatar /></Link>
        <div className="passButton" aria-hidden="true">
          <span className="pass foil"><Wordmark /><Art name={`stamp-${look}`} className="stamp" />
            <small>Day {day.date.slice(8)}</small></span>
        </div>
        <div className="balance"><small>{left == null ? "Calories logged" : left < 0 ? "Calories over" : "Calories left"}</small>
          <div>{partial && (left == null || left < 0 ? "≥" : "≤")}{calories}</div>
        </div>
      </div>
      <div className="dayTitle">
        <div><h1>{props.title}</h1><small>{props.eyebrow}</small></div>
        {props.onToday && <button type="button" onClick={props.onToday}><Icon name="back" size={16} />Back to today</button>}
      </div>
      <div className="nextMeal">
        <div>
          <span>{next ? "Next · " + clock(next.time) : "Plan"}</span>
          <b>{next?.name ?? (day.slots.some(slot => slot.meal) ? "Every planned meal is logged" : "Nothing planned yet")}</b>
        </div>
        <AskDash title={next?.name ?? "Day plan"} flow="today" label="Ask Dash about tonight"
          context={next ? day.date + " · " + clock(next.time) + " · " + n(next.kcal) + " kcal" : day.date} />
      </div>
      <div className="todayPrimary">
        {primary === "setup" && <><Link href="/settings#goals">Set up your targets</Link>
          <p>You have no calorie or macro targets yet. You can still log what you eat.</p></>}
        {primary === "meal" && <>
          <button type="button" {...control} onClick={logMeal} aria-describedby={next!.mark ? "next-meal-mark" : undefined}>
            {!next!.mark && <Icon name="check" size={18} />}<span>{next!.mark ? "Review" : "Log"} {next!.name}</span></button>
          {next!.mark && <div id="next-meal-mark" className="mealMark"><RuleMark mark={next!.mark} /></div>}
        </>}
        {primary === "log" && logButton(true)}
      </div>
      <div className="roundActions">
        {primary !== "log" ? logButton(false)
          : onScan && <button type="button" onClick={onScan}><span><Icon name="scan" size={21} /></span>Scan</button>}
        <button type="button" aria-haspopup="dialog" aria-expanded={section !== null} onClick={() => show("More")}><span><Icon name="dots" size={21} /></span>More</button>
      </div>
      <Score row={health.row} minutes={minutes} protein={day.consumed.protein} partial={partial} />
      <Nutrition day={day} live={props.live} store={props.store} water={water} />
    </div>
    <dialog ref={panel} aria-modal="true" aria-labelledby={section ? sheetTitleId : undefined}
      aria-label={section ? undefined : "Day details"} className="pass-sheet" onClose={handleDialogClose}
      onClick={(event) => { if (event.target === panel.current) dismissSheet(panel.current); }}>
      <div className={"sheet" + (section === "Live widgets" ? " widget-sheet" : "")}>
        <div className="sheetTitle" data-pull-handle="" onPointerDown={pullSheet}><span id={sheetTitleId}>{section}</span><button type="button" aria-label="Close" onClick={() => dismissSheet(panel.current)}><Icon name="x" /></button></div>
        {section === "More" && <>
          {onScan && <button className="row" type="button" onClick={() => leaveFor(onScan)}>Scan <Icon name="scan" /></button>}
          <Link className="row" href="/foods#recipes">Cook <Icon name="cook" /></Link>
          <button className="row" type="button" onClick={() => show("Meal details")}>Meal details <Icon name="foods" /></button>
          <button className="row" type="button" onClick={() => show("Meals logged")}>Meals logged <Icon name="history" /></button>
          <button className="row" type="button" onClick={() => leaveFor(onWater)}>Log water <Icon name="water" /></button>
          <button className="row" type="button" onClick={openDayControls}>Calendar and day settings <Icon name="settings" /></button>
          <Link className="row" href={day.date === props.today ? "/week" : `/week?d=${day.date}`}>Week <Icon name="week" /></Link>
          <button className="row" type="button" onClick={() => show("Daily score")}>Daily score <Icon name="heart" /></button>
          <button className="row" type="button" onClick={() => show("Live widgets")}>Live widgets <Icon name="bell" /></button>
          <button className="row" type="button" onClick={() => show("Share")}>Share <Icon name="send" /></button>
        </>}
        {section === "Meals logged" && <MealRows {...props} onLeave={closeForHandoff} />}
        {section === "Meal details" && <>
          {next && planned ? <>
            <SlotRuleMarkLine mark={next.mark ?? null} />
            <GeneratedMeal heading="h3" node={{
              type: "meal", view: "plate", name: next.name, eyebrow: day.date + " · " + clock(next.time), ...planned.macros,
              items: planned.ruleMark === null && !plannedRuleMark(planned)
                ? planned.components.map(item => `${formatCount(item.qty)} ${item.unit} ${item.name}`) : undefined,
            }} />
          </> : <><h3>Day plan</h3><div className="row">{day.date}</div></>}
          <button className="primary" type="button" onClick={openPlan}>Open {next ? "meal" : "plan"}</button>
        </>}
        {section === "Share" && <>
          <p>{text}</p>
          <button type="button" className="primary" onClick={async () => {
            try {
              if (navigator.share) { await navigator.share({ text }); close(); }
              else { await navigator.clipboard.writeText(text); setCopied("Copied"); }
            } catch (e) {
              if ((e as Error).name !== "AbortError") setCopied("Select the text above to copy it.");
            }
          }}>Share summary</button>
          <p role="status" aria-live="polite" aria-atomic="true">{copied}</p>
        </>}
        {section === "Daily score" && <>
          <p>{health.row?.readiness_score == null ? "No readiness reading for this day." : "Readiness from your connected health source. Dots show available readings."}</p>
          {health.offline && <p>Showing saved readings while offline.</p>}
          <Link href="/train" className="primary">Activity and sleep</Link>
        </>}
        {section === "Live widgets" && <Widgets row={health.row} minutes={minutes} water={water} next={next}
          protein={day.consumed.protein} partial={partial} onScore={() => show("Daily score")} onPlan={openPlan}
          onWater={() => leaveFor(onWater)} />}
      </div>
    </dialog>
  </Kit>;
}
