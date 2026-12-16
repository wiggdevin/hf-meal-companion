"use client";

import { useState } from "react";
import { localDate } from "@/lib/coach/chat-state";
import { loadStore } from "@/lib/store";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { resolveStripDay } from "@/lib/today/resolve-strip-day";
import { dayHasPartialNutrition } from "@/lib/resolve";
import CompanionFace from "@/components/dash/DashFace";
import { expressions } from "@/components/dash/companions";
import { Art, Icon, Kit } from "./Kit";

const previews = ["idle", "listen", "think", "done"] as const;
const prompts = [
  ["Read today’s log", "Summarize the meals I logged today."],
  ["Find a dinner under $8", "What could I have for dinner under $8 after my run?"],
  ["Check your protein", "How much protein have I logged today?"],
];

function readings(tz: string) {
  const owner = currentAccountOrNull();
  if (!owner || !isCurrent(owner)) return [];
  const store = loadStore();
  const today = localDate(tz);
  return Array.from({ length: 7 }, (_, i) => {
    const date = shiftCalendarDay(today, i - 6);
    const label = "SMTWTFS"[new Date(date + "T12:00:00").getDay()];
    if (!store.days[date]) return { date, label, value: null };
    const day = resolveStripDay(store, date, { accepted: null, recipeAccessEnabled: false, ruleReviewReady: false });
    const logged = day.slots.some((slot) => slot.eaten) || day.extras.length > 0;
    return { date, label, value: logged && !dayHasPartialNutrition(day) ? Math.round(day.consumed.protein) : null };
  });
}

export function ProteinChart({ week }: { week: ReturnType<typeof readings> }) {
  const logged = week.flatMap(({ value }) => value === null ? [] : [value]);
  const max = Math.max(...logged, 1);
  if (!logged.length) return null;
  const mean = Math.round(logged.reduce((a, b) => a + b, 0) / logged.length);
  return <div className="chart" role="img" aria-label={`Protein: ${logged.length} of 7 days, ${mean} grams average`}>
    <div className="row" aria-hidden="true"><b>Protein</b><small>{logged.length} of 7 days · {mean} g avg</small></div>
    <div className="bars" aria-hidden="true">{week.map(({ date, label, value }) =>
      <div key={date} title={date}>
        <span>{value ?? "—"}</span>
        <i style={{ height: 64 * (value ?? 0) / max }} /><small>{label}</small>
      </div>)}</div>
  </div>;
}

export default function Coach({ tz, send, disabled }: { tz: string; send: (text: string) => boolean; disabled: boolean }) {
  const [index, setIndex] = useState(3);
  const [week] = useState(() => readings(tz));
  const [question, setQuestion] = useState(1);
  return <Kit screen="coach" className="live-coach">
    <div className="coachContent">
      <div className="coachTitle">JADOS / Dash</div>
      <div className="orbSet" data-state={index}>
        <div className="coachOrbWrap"><Art name="orb" className="orb" /><CompanionFace size={64} state={previews[index]} /></div>
        <div className="stateRow" role="group" aria-label="Preview Dash expressions">
          {previews.map((state, i) => <button key={state} type="button" aria-pressed={index === i}
            className={i === index ? "selected" : ""} aria-label={"Preview " + expressions[state][0]}
            onClick={() => setIndex(i)}><Icon name={["moon", "mic", "wave", "star"][i]} size={18} /></button>)}
        </div>
      </div>
      <div className="request">{prompts[question][1]}</div>
      <div className="tasks"><Icon name="tiles" size={26} /><div role="group" aria-label="Suggested prompts">{prompts.map(([label], i) =>
        <button type="button" key={label} onClick={() => setQuestion(i)}
          aria-pressed={question === i}>{label}</button>)}</div><div className="chips"><i>Preview</i></div></div>
      <p className="reply">What caught your eye? Ask about a meal or send a photo.</p>
      <ProteinChart week={week} />
      <div className="suggest"><button type="button" disabled={disabled}
        onClick={() => send(prompts[question][1])}>Ask Dash <Icon name="send" size={16} /></button></div>
    </div>
  </Kit>;
}
