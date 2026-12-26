import { Dumbbell, Equal, Flame, RefreshCw } from "lucide-react";
import { DEFAULT_RATE_BP, RATE_PRESETS_BP } from "@/lib/profile/rate-goal";
import type { Goal } from "@/lib/types";
import { PACE } from "@/components/goal-rate-copy";
import { GOAL_LABEL } from "./goal-copy";
import PickButton from "./PickButton";
import { CAPTION, FIELD_LABEL } from "./settings-styles";

export type GoalChoice = { goal: Goal; goalRateBpWeek: number };
const GOALS = [["lose_fat", Flame], ["recomp", RefreshCw], ["maintain", Equal], ["gain_muscle", Dumbbell]] as const;

/** The goal, and how fast for the two goals that have a pace. A note takes the place of what the pace comes to. A pace that is held is not offered. Plain values in, one choice out, so a chat card can show it too. */
export default function GoalPicker({ goal, rate, held = false, note, onChange }: {
  goal: Goal | null; rate: number | null; held?: boolean; note?: string | null; onChange: (choice: GoalChoice) => void;
}) {
  const paces = goal ? RATE_PRESETS_BP[goal] : [];
  const pct = goal && rate && paces.includes(rate) ? Math.abs(rate) / 100 : null;
  return <div className="flex flex-col gap-5">
    <div role="group" aria-label="Goal" className="grid grid-cols-2 gap-2">{GOALS.map(([id, Icon]) =>
      <PickButton key={id} on={goal === id} aria-pressed={goal === id} className="min-h-16 gap-2.5 px-3.5 text-left"
        onClick={() => goal !== id && onChange({ goal: id, goalRateBpWeek: DEFAULT_RATE_BP[id] })}>
        <Icon size={20} className="shrink-0" aria-hidden="true" />{GOAL_LABEL[id]}</PickButton>)}</div>
    {goal && !held && paces.length > 1 && <div className="flex flex-col gap-2">
      <span className={FIELD_LABEL}>How fast</span>
      <div role="group" aria-label="How fast" className="grid grid-cols-3 gap-2">{paces.map((bp, i) =>
        <PickButton key={bp} on={rate === bp} aria-pressed={rate === bp} className="justify-center px-2"
          onClick={() => rate !== bp && onChange({ goal, goalRateBpWeek: bp })}>{PACE[i]}</PickButton>)}</div>
      {!note && <p className={`m-0 ${CAPTION}`}>{pct === null ? "No pace is chosen, so your calories hold your weight."
        : `About ${pct}% of your body weight ${goal === "lose_fat" ? "lost" : "gained"} each week.`}</p>}
    </div>}
    {note && <p role="status" className={`m-0 ${CAPTION}`}>{note}</p>}
  </div>;
}
