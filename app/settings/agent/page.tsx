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
import NoticeTurn from "@/components/settings/NoticeTurn";
import SettingsRow from "@/components/settings/SettingsRow";
import { CAPTION } from "@/components/settings/settings-styles";
import StylePicker from "@/components/settings/StylePicker";
import { useOpenRows } from "@/components/settings/use-open-rows";
import { useSettingsController } from "@/components/settings/use-settings-controller";
import { useSettingsWrite } from "@/components/settings/use-settings-write";
import ActionFeedbackToast, { type ActionFeedbackPhase } from "@/components/ui/ActionFeedback";
import CardFrame from "@/components/ui/CardFrame";
import PageTitle from "@/components/ui/PageTitle";
import { agentPrefsOf, type StoredAgentPrefs } from "@/lib/agent-prefs";
import { COMPANION_UI_ENABLED } from "@/lib/today/companion-ui";

const ROWS = ["goal", "style", "look"] as const;
const FACE: Partial<Record<ActionFeedbackPhase, Expression>> = { pending: "act", success: "done", failed: "error" };

export default function AgentPage() {
  const state = useSettingsController({ health: false }), row = useOpenRows(state !== null, ROWS);
  const { skin, look, failed, choose } = useAppearanceChoice();
  // A choice shows at the tap. Once every tap of its kind has settled, what is saved shows again, so a refused one goes back.
  const [goalTapped, setGoalTapped] = useState<GoalChoice | null>(null), goalsInFlight = useRef(0);
  const goalWrite = useSettingsWrite(async (goal: GoalChoice) => {
    try { await state?.writeProfile(goal); } finally { if ((goalsInFlight.current -= 1) === 0) setGoalTapped(null); }
  }, { queue: false });
  // How it talks is saved on the phone. It has a line of its own, so it never waits for a goal on its way to the server.
  const [agentTapped, setAgentTapped] = useState<StoredAgentPrefs>({}), agentInFlight = useRef(0);
  const agentWrite = useSettingsWrite(async (patch: StoredAgentPrefs) => {
    try { await state?.writeAgent(patch); } finally { if ((agentInFlight.current -= 1) === 0) setAgentTapped({}); }
  }, { queue: false });
  if (!state) return null;
  const saved = state.settings, settings = goalTapped ? { ...saved, ...goalTapped } : saved, rate = settings.goalRateBpWeek ?? null;
  const pick = (next: GoalChoice) => {
    goalsInFlight.current += 1; setGoalTapped(next); goalWrite.write(next);
  };
  const agent = { ...agentPrefsOf(saved.dietPrefs), ...agentTapped };
  const setUp = (next: StoredAgentPrefs) => {
    agentInFlight.current += 1; setAgentTapped((t) => ({ ...t, ...next })); agentWrite.write(next);
  };
  const outcome = rate ? rateOutcome(settings) : undefined;
  const pinned = saved.trainingKcal !== null || saved.restKcal !== null;
  // A hold is about the person, not about one goal, so it counts for a goal that is still being saved too.
  const held = paceHeld(saved);
  const note = pinned ? "The calories you set yourself stay the same. You can reset them in Settings, under Body & targets."
    : held ? (rate ? PACE_HELD_NOTE : null)
    : outcome && rate ? rateClampCopy(outcome, rate) : null;
  // The numbers come from the plan that was saved with the goal, so a goal that is still being saved is named without them.
  const plan = goalTapped ? null : saved.activeTargetProfile;
  return <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-8">
    <PageTitle title="Your agent" back={{ href: "/settings", label: "Settings" }} />
    {[goalWrite.feedback, agentWrite.feedback, { notice: state.saveError ? { tone: "error" as const, message: state.saveError } : null, dismiss: state.clearSaveError }]
      .map(({ notice, dismiss }, i) => <NoticeTurn key={i} message={notice?.message}><ActionFeedbackToast notice={notice} onDismiss={dismiss} /></NoticeTurn>)}
    <CardFrame tone="ink">
      <AgentStage skin={skin} look={look} failed={failed} onChange={choose} state={FACE[goalWrite.feedback.phase] ?? FACE[agentWrite.feedback.phase]}
        line={agentLine(settings.goal, plan?.training.kcal ?? null, plan?.rest.kcal ?? null)} />
      <div className="flex flex-col">
        <SettingsRow {...row("goal")} title="Its goal for you" summary={withFocusSummary(goalSummary(settings, held), agent.agentFocus)}>
          <GoalPicker goal={settings.goal ?? null} rate={rate} held={held} note={note} onChange={pick} />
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
