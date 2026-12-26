"use client";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { companions, skins, type Companion, type Expression } from "./companions";
import { DashFace } from "./DashFace";
import { useAppearanceChoice, type Appearance } from "./use-appearance";

/** The agent, large, with one line in its own words. An arrow changes the face at once: nothing opens, nothing to confirm. */
export default function AgentStage({ skin, look, line, state = "idle", failed = false, onChange }: Appearance & {
  line: string; state?: Expression; failed?: boolean; onChange: (change: Partial<Appearance>) => void;
}) {
  const step = (by: number): Companion => skins[(skins.length + skins.indexOf(skin) + by) % skins.length];
  const arrow = (by: number, label: string, Arrow: typeof ChevronLeft) =>
    <button type="button" aria-label={label} onClick={() => onChange({ skin: step(by) })}><Arrow aria-hidden="true" /></button>;
  return <section className="dash-picker" data-look={look} aria-label="Your agent">
    <div className="dash-stage">{arrow(-1, "Previous face", ChevronLeft)}
      <div className="dash-orbit"><DashFace key={skin} skin={skin} state={state} size={146} /></div>
      {arrow(1, "Next face", ChevronRight)}</div>
    <p className="dash-name" aria-live="polite">{companions[skin].name}</p>
    <p className="dash-line">{line}</p>
    {failed && <p role="alert">Couldn’t save on this device. Check storage and try again.</p>}
  </section>;
}

/** The same stage, for a screen that has nothing else to do with the look. */
export function OwnAgentStage({ line }: { line: string }) {
  const { choose, ...own } = useAppearanceChoice();
  return <AgentStage {...own} line={line} onChange={choose} />;
}
