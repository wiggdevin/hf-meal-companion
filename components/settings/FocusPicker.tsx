import { Carrot, CookingPot, Dumbbell, PiggyBank, Sparkles, Timer } from "lucide-react";
import { toggleFocus, type AgentFocus } from "@/lib/agent-prefs";
import { FOCUS_LABEL } from "./agent-copy";
import PickButton from "./PickButton";
import { CAPTION, FIELD_LABEL } from "./settings-styles";

const FOCUSES = [["protein", Dumbbell], ["cook", CookingPot], ["spend", PiggyBank],
  ["vegetables", Carrot], ["quick", Timer], ["new_foods", Sparkles]] as const;

/** What the agent gives an extra push on, two at most. Plain values in, the new list out, so a chat card can show it too. */
export default function FocusPicker({ focus, onChange }: { focus: readonly AgentFocus[]; onChange: (focus: AgentFocus[]) => void }) {
  return <div className="flex flex-col gap-2">
    <span className={FIELD_LABEL}>Give me an extra push on</span>
    <div role="group" aria-label="Extra push" className="grid grid-cols-2 gap-2">{FOCUSES.map(([id, Icon]) =>
      <PickButton key={id} on={focus.includes(id)} aria-pressed={focus.includes(id)} className="gap-2.5 px-3.5 text-left"
        onClick={() => onChange(toggleFocus(focus, id))}>
        <Icon size={18} className="shrink-0" aria-hidden="true" />{FOCUS_LABEL[id]}</PickButton>)}</div>
    <p className={`m-0 ${CAPTION}`}>Pick one or two. It leans this way when it answers you. Your food rules and numbers stay the same.</p>
  </div>;
}
