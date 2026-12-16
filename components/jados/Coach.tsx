"use client";

import { useState, type CSSProperties } from "react";
import "@/app/jados-coach.css";
import { localDate } from "@/lib/coach/chat-state";
import { openProgramBuilder } from "@/lib/coach/program-intent";
import { loadStore } from "@/lib/store";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { resolveStripDay } from "@/lib/today/resolve-strip-day";
import { dayHasPartialNutrition } from "@/lib/resolve";
import CompanionFace from "@/components/dash/DashFace";
import { Art, Kit } from "./Kit";

type PromptTile = {
  id: string;
  eyebrow: string;
  label: string;
  prompt?: string;
  kind: "program" | "prompt";
};

const PROMPT_TILES: readonly PromptTile[] = [
  { id: "build-program", eyebrow: "TRAIN", label: "Build a training program", kind: "program" },
  {
    id: "today-log",
    eyebrow: "TODAY",
    label: "Read today's log",
    prompt: "Summarize the meals I logged today.",
    kind: "prompt",
  },
  {
    id: "dinner-budget",
    eyebrow: "DINNER",
    label: "Find a dinner under $8",
    prompt: "What could I have for dinner under $8 after my run?",
    kind: "prompt",
  },
  {
    id: "check-protein",
    eyebrow: "MACROS",
    label: "Check your protein",
    prompt: "How much protein have I logged today?",
    kind: "prompt",
  },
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
        <i
          className="protein-bar"
          style={{ "--h": `${Math.round((64 * (value ?? 0)) / max)}px` } as CSSProperties}
        /><small>{label}</small>
      </div>)}</div>
  </div>;
}

export default function Coach({
  tz,
  send,
  disabled,
  onBuildProgram,
}: {
  tz: string;
  send: (text: string) => boolean;
  disabled: boolean;
  onBuildProgram?: () => void;
}) {
  const [week] = useState(() => readings(tz));
  return <Kit screen="coach" className="live-coach">
    <div className="coachContent">
      <div className="orbSet">
        <div className="coachOrbWrap">
          <Art name="orb" className="orb" />
          <CompanionFace size={64} state="idle" />
        </div>
        <div className="coach-empty-head">
          <p className="coach-empty-prompt">What caught your eye?</p>
          <p className="coach-empty-sub">Ask about a meal, send a photo, or build your week.</p>
        </div>
      </div>
      <div className="coach-prompt-tiles" role="group" aria-label="Suggested prompts">
        {PROMPT_TILES.map((tile) => (
          <button
            key={tile.id}
            type="button"
            disabled={tile.kind === "prompt" && disabled}
            data-primary={tile.kind === "program" ? "true" : undefined}
            className="coach-prompt-tile min-h-11"
            onClick={() => {
              if (tile.kind === "program") {
                if (onBuildProgram) onBuildProgram();
                else openProgramBuilder();
                return;
              }
              if (tile.prompt) send(tile.prompt);
            }}
          >
            <span className="coach-prompt-eyebrow">{tile.eyebrow}</span>
            <span>{tile.label}</span>
          </button>
        ))}
      </div>
      <ProteinChart week={week} />
    </div>
  </Kit>;
}
