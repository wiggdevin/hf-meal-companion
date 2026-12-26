import { GraduationCap, Leaf, Smile, Zap } from "lucide-react";
import type { AgentStyle } from "@/lib/agent-prefs";
import { STYLE_LABEL, STYLE_SAMPLE } from "./agent-copy";
import PickButton from "./PickButton";
import { CAPTION, FIELD_LABEL, PANEL_TEXT } from "./settings-styles";

const STYLES = [["calm", Leaf], ["cheerful", Smile], ["direct", Zap], ["teacher", GraduationCap]] as const;

/** How the agent talks, with one line in that voice. Plain values in, one choice out, so a chat card can show it too. */
export default function StylePicker({ style, onChange }: { style: AgentStyle; onChange: (style: AgentStyle) => void }) {
  return <div className="flex flex-col gap-4">
    <div role="group" aria-label="How it talks" className="grid grid-cols-2 gap-2">{STYLES.map(([id, Icon]) =>
      <PickButton key={id} on={style === id} aria-pressed={style === id} className="min-h-16 gap-2.5 px-3.5 text-left"
        onClick={() => style !== id && onChange(id)}>
        <Icon size={20} className="shrink-0" aria-hidden="true" />{STYLE_LABEL[id]}</PickButton>)}</div>
    <div className="flex flex-col gap-1.5" aria-live="polite">
      <span className={FIELD_LABEL}>After a lunch, it says something like</span>
      <p className={`m-0 ${PANEL_TEXT}`}>“{STYLE_SAMPLE[style]}”</p>
    </div>
    <p className={`m-0 ${CAPTION}`}>This changes how it answers you in the chat, on all your devices.</p>
  </div>;
}
