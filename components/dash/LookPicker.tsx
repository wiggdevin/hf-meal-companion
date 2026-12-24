import { Check } from "lucide-react";
import { companions, looks, skins, type Look } from "./companions";
import { DashFace } from "./DashFace";
import type { Appearance } from "./use-appearance";

/** Every face, and the colours of the app around it. Plain values in, one change out, so a chat card can show it too. */
export default function LookPicker({ skin, look, onChange }: Appearance & { onChange: (change: Partial<Appearance>) => void }) {
  return <div className="dash-picker" data-look={look}>
    <div className="dash-grid" role="group" aria-label="Face">{skins.map((id) =>
      <button key={id} type="button" aria-pressed={skin === id} onClick={() => onChange({ skin: id })}>
        {skin === id && <Check size={14} strokeWidth={3} aria-hidden="true" />}<DashFace skin={id} size={48} />{companions[id].name}
      </button>)}</div>
    <div className="dash-looks" role="group" aria-label="App colours">{(Object.keys(looks) as Look[]).map((key) =>
      <button key={key} type="button" aria-pressed={look === key} onClick={() => onChange({ look: key })}>
        <span className="dash-swatch" data-look={key} aria-hidden="true" />{looks[key]}</button>)}</div>
  </div>;
}
