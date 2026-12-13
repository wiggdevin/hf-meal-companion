"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import type { ResolvedDay, Store } from "@/lib/types";
import type { TodayBodyState } from "@/lib/health/today-card";
import type { TodayLive } from "@/lib/today/resolve-inputs";
import type { WaterRead } from "@/lib/water-client";
import { useAppearance } from "@/components/dash/use-appearance";
import { formatCount } from "@/lib/plan/ingredient-step";
import { SlotRuleMarkLine } from "@/components/SlotRuleMarks";
import GeneratedMeal from "./MealPanel";
import AskDash from "./AskDash";
import { dismissSheet, pullSheet, tapFeedback } from "./phone-motion";
import { nextMeal } from "@/lib/today/board";
import { dayHasPartialNutrition } from "@/lib/resolve";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { resolveStripDay } from "@/lib/today/resolve-strip-day";
import { loggedMeals } from "@/lib/today/jados";
import { openSlotCard } from "@/lib/today/open-slot-card";
import { Art, Avatar, Icon, Kit, Wordmark } from "./Kit";
import Nutrition from "./Nutrition";
import Score, { useTraining } from "./Score";

const Widgets = dynamic(() => import("./Widgets"));

type Props = {
  day: ResolvedDay; store: Store; live: TodayLive; today: string; minutes: number | null;
  health: TodayBodyState; bodyEnabled: boolean; water?: WaterRead;
  logButton: ReactNode; onScan?: () => void; onEntry: (id: string) => void;
  onDate: (date: string) => void; onWater: () => void;
};

const n = (value: number) => Math.round(value).toLocaleString("en-US");

function MealRows({ day, store, live, onEntry, onDate, today }: Props) {
  const previous = shiftCalendarDay(day.date, -1);
  const groups = [{ date: day.date, items: loggedMeals(day) }];
  if (store.days[previous]) groups.push({ date: previous, items: loggedMeals(resolveStripDay(store, previous, live)) });
  return <div className="mealList light">
    <strong>Meals logged</strong>
    {groups.map(({ date, items }, i) => items.length > 0 && <section key={date}>
      <small>{day.date === today ? (i ? "Yesterday" : "Today") : date}</small>
      {items.map((meal, j) =>
        <button type="button" key={meal.key} onClick={() => {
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
  const { day, health, bodyEnabled, water, logButton, onScan, onWater } = props;
  const { look } = useAppearance();
  const minutes = useTraining(day.date, bodyEnabled);
  const next = nextMeal(day.slots, props.minutes);
  const planned = next && day.slots.find(slot => slot.slot === next.slot);
  const partial = dayHasPartialNutrition(day);
  const left = day.targets ? day.targets.kcal - day.consumed.kcal : null;
  const [whole, decimal] = Math.abs(left ?? day.consumed.kcal).toLocaleString("en-US", {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).split(".");
  const panel = useRef<HTMLDialogElement>(null);
  const [section, setSection] = useState<"Meal details" | "Daily score" | "Share" | "Live widgets" | null>(null);
  const [copied, setCopied] = useState("");
  function show(title: NonNullable<typeof section>) {
    setCopied("");
    tapFeedback("select");
    setSection(title);
  }
  useEffect(() => {
    if (section && !panel.current?.open) panel.current?.showModal();
  }, [section]);
  function close() { panel.current?.close(); }
  const text = `JADOS · ${day.date} · ${partial ? "At least " : ""}${n(day.consumed.kcal)} kcal logged · ${n(day.consumed.protein)} g protein`;
  const openPlan = () => {
    close();
    if (next) openSlotCard(next.slot);
    else {
      const controls = document.querySelector<HTMLDetailsElement>("#day-controls");
      if (!controls) return;
      controls.open = true;
      controls.scrollIntoView({ block: "start" });
      controls.querySelector("summary")?.focus({ preventScroll: true });
    }
  };
  return <Kit screen={`today ${section === "Meal details" ? "lower" : ""}`} className="today-surface">
    <div className="todayScroll">
      <div className="passArea">
        <div className="aura" />
        <Link href="/settings" className="leftAvatar" aria-label="Profile"><Avatar /></Link>
        <button type="button" className="passButton" onClick={() => show("Meal details")} aria-label="Open meal details">
          <span className="pass foil"><Wordmark /><Art name={`stamp-${look}`} className="stamp" />
            <small>Day {day.date.slice(8)}</small></span>
        </button>
        <button type="button" className="bell" aria-label="Live widgets" onClick={() => show("Live widgets")}><Icon name="bell" /></button>
        <div className="balance"><small>{left == null ? "Calories logged" : left < 0 ? "Calories over" : "Calories left"}</small>
          <div>{partial && (left == null || left < 0 ? "≥" : "≤")}{whole}<span>.{decimal}</span></div>
        </div>
      </div>
      <div className="roundActions">
        {logButton}
        {onScan && <button type="button" onClick={onScan}><span><Icon name="scan" size={21} /></span>Scan</button>}
        <Link href="/foods#recipes"><span><Icon name="cook" size={21} /></span>Cook</Link>
        <button type="button" onClick={() => show("Share")}><span><Icon name="send" size={21} /></span>Share</button>
      </div>
      <Score row={health.row} minutes={minutes} protein={day.consumed.protein} partial={partial} onOpen={() => show("Daily score")} />
      <div className="nextMeal">
        <button type="button" onClick={openPlan}>
          <span>{next ? "Next · " + next.time : "Plan"}</span>
          <b>{next?.name ?? "View your day"}</b>
        </button>
        <AskDash title={next?.name ?? "Day plan"} flow="today" label="Ask Dash about tonight"
          context={next ? day.date + " · " + next.time + " · " + n(next.kcal) + " kcal" : day.date} />
      </div>
      <Nutrition day={day} live={props.live} store={props.store} water={water} onWater={onWater} />
      <MealRows {...props} />
    </div>
    <dialog ref={panel} aria-label={section ?? "Day details"} className="pass-sheet" onClose={() => setSection(null)}
      onClick={(event) => { if (event.target === panel.current) dismissSheet(panel.current); }}>
      <div className={"sheet" + (section === "Live widgets" ? " widget-sheet" : "")}>
        <div className="sheetTitle" data-pull-handle="" onPointerDown={pullSheet}>{section}<button type="button" aria-label="Close" onClick={() => dismissSheet(panel.current)}><Icon name="x" /></button></div>
        {section === "Meal details" && <>
          {next && planned ? <>
            <SlotRuleMarkLine mark={planned.ruleMark ?? null} />
            <GeneratedMeal heading="h3" node={{
              type: "meal", view: "plate", name: next.name, eyebrow: day.date + " · " + next.time, ...planned.macros,
              items: planned.ruleMark === null && !planned.componentRuleMarks?.some(Boolean)
                ? planned.components.map(item => `${formatCount(item.qty)} ${item.unit} ${item.name}`) : undefined,
            }} />
          </> : <><h3>Day plan</h3><div className="row">{day.date}</div></>}
          <button className="primary" type="button" onClick={openPlan}>Open {next ? "meal" : "plan"}</button>
          <button className="row" type="button" onClick={() => { close(); onWater(); }}>Log water <Icon name="water" /></button>
          <Link className="row" href="/week">Week <Icon name="week" /></Link>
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
          <p role="status">{copied}</p>
        </>}
        {section === "Daily score" && <>
          <p>{health.row?.readiness_score == null ? "No readiness reading for this day." : "Readiness from your connected health source. Dots show available readings."}</p>
          {health.offline && <p>Showing saved readings while offline.</p>}
          <Link href="/body" className="primary">Activity and sleep</Link>
        </>}
        {section === "Live widgets" && <Widgets row={health.row} minutes={minutes} water={water} next={next}
          protein={day.consumed.protein} partial={partial} onScore={() => show("Daily score")} onPlan={openPlan}
          onWater={() => { close(); onWater(); }} />}
      </div>
    </dialog>
  </Kit>;
}
