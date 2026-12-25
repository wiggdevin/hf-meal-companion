"use client";

import { useRef, useState } from "react";
import AgentStage from "@/components/dash/AgentStage";
import { companions, type Expression } from "@/components/dash/companions";
import LookPicker from "@/components/dash/LookPicker";
import { useAppearanceChoice } from "@/components/dash/use-appearance";
import { PACE_HELD_NOTE, rateClampCopy } from "@/components/goal-rate-copy";
import CompanionSection from "@/components/settings/CompanionSection";
import BackgroundPicker from "@/components/settings/BackgroundPicker";
import { STYLE_LABEL, withFocusSummary } from "@/components/settings/agent-copy";
import FocusPicker from "@/components/settings/FocusPicker";
import GoalPicker, { type GoalChoice } from "@/components/settings/GoalPicker";
import { agentLine, goalSummary, paceHeld, rateOutcome } from "@/components/settings/goal-copy";
import SettingsRow from "@/components/settings/SettingsRow";
import { CAPTION } from "@/components/settings/settings-styles";
import StylePicker from "@/components/settings/StylePicker";
import { useOpenRows } from "@/components/settings/use-open-rows";
import type { ProfilePatch } from "@/components/settings/profile-write";
import { useSettingsController } from "@/components/settings/use-settings-controller";
import { useSettingsWrite } from "@/components/settings/use-settings-write";
import ActionFeedbackToast, { type ActionFeedbackPhase } from "@/components/ui/ActionFeedback";
import CardFrame from "@/components/ui/CardFrame";
import PageTitle from "@/components/ui/PageTitle";
import { agentPrefsOf, type StoredAgentPrefs } from "@/lib/agent-prefs";
import { COMPANION_UI_ENABLED } from "@/lib/today/companion-ui";

const ROWS = ["goal", "style", "look"] as const;
type Patch = { profile: ProfilePatch } | { agent: StoredAgentPrefs };
const FACE: Partial<Record<ActionFeedbackPhase, Expression>> = { pending: "act", success: "done", failed: "error" };

export default function AgentPage() {
  const state = useSettingsController({ health: false }), row = useOpenRows(state !== null, ROWS);
  const { skin, look, failed, choose } = useAppearanceChoice();
  // A choice shows at the tap. Once every tap has settled, what is saved shows again, so a refused one goes back.
  const [tapped, setTapped] = useState<{ goal?: GoalChoice; agent?: StoredAgentPrefs }>({}), inFlight = useRef(0);
  const { feedback, write } = useSettingsWrite(async (patch: Patch) => {
    try { await ("agent" in patch ? state?.writeAgent(patch.agent) : state?.writeProfile(patch.profile)); }
    finally { if ((inFlight.current -= 1) === 0) setTapped({}); }
  });
  if (!state) return null;
  const saved = state.settings, settings = tapped.goal ? { ...saved, ...tapped.goal } : saved, rate = settings.goalRateBpWeek ?? null;
  const pick = (next: GoalChoice) => {
    inFlight.current += 1; setTapped((t) => ({ ...t, goal: next }));
    write({ profile: next });
  };
  const agent = { ...agentPrefsOf(saved.dietPrefs), ...tapped.agent };
  const setUp = (next: StoredAgentPrefs) => {
    inFlight.current += 1; setTapped((t) => ({ ...t, agent: { ...t.agent, ...next } }));
    write({ agent: next });
  };
  const outcome = rate ? rateOutcome(settings) : undefined;
  const pinned = saved.trainingKcal !== null || saved.restKcal !== null;
  const note = pinned ? "You set your own calories, so they stay the same. You can reset them in Settings, under Body & targets."
    : paceHeld(saved) && settings.goal === saved.goal ? PACE_HELD_NOTE
    : outcome && rate ? rateClampCopy(outcome, rate) : null;
  // The numbers belong to the saved goal, so a goal that is still being saved is named without them.
  const kcal = (day: { kcal: number } | null) => tapped.goal ? null : day?.kcal ?? null;
  return <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-8">
    <PageTitle title="Your agent" back={{ href: "/settings", label: "Settings" }} />
    <ActionFeedbackToast notice={feedback.notice ?? (state.saveError ? { tone: "error", message: state.saveError } : null)}
      onDismiss={() => { feedback.dismiss(); state.clearSaveError(); }} />
    <CardFrame tone="ink">
      <AgentStage skin={skin} look={look} failed={failed} onChange={choose} state={FACE[feedback.phase]}
        line={agentLine(settings.goal, kcal(state.trainingResolved), kcal(state.restResolved))} />
      <div className="flex flex-col">
        <SettingsRow {...row("goal")} title="Its goal for you" summary={withFocusSummary(goalSummary(settings), agent.agentFocus)}>
          <GoalPicker goal={settings.goal ?? null} rate={rate} note={note} onChange={pick} />
          <FocusPicker focus={agent.agentFocus} onChange={(agentFocus) => setUp({ agentFocus })} />
        </SettingsRow>
        <SettingsRow {...row("style")} title="How it talks" summary={STYLE_LABEL[agent.agentStyle]}>
          <StylePicker style={agent.agentStyle} onChange={(agentStyle) => setUp({ agentStyle })} />
        </SettingsRow>
        <SettingsRow {...row("look")} title="What it looks like" summary={companions[skin].name}>
          <LookPicker skin={skin} look={look} onChange={choose} />
          <BackgroundPicker />
          <p className={`m-0 ${CAPTION}`}>The look stays on this phone.</p>
          {COMPANION_UI_ENABLED && <CompanionSection />}
        </SettingsRow>
      </div>
    </CardFrame>
  </main>;
}
