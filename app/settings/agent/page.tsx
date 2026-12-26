"use client";

import { useRef, useState } from "react";
import AgentStage from "@/components/dash/AgentStage";
import { companions, type Expression } from "@/components/dash/companions";
import LookPicker from "@/components/dash/LookPicker";
import { useAppearanceChoice } from "@/components/dash/use-appearance";
import { PACE_HELD_NOTE, rateClampCopy } from "@/components/goal-rate-copy";
import CompanionSection from "@/components/settings/CompanionSection";
import BackgroundPicker from "@/components/settings/BackgroundPicker";
import GoalPicker, { type GoalChoice } from "@/components/settings/GoalPicker";
import { agentLine, goalSummary, paceHeld, rateOutcome } from "@/components/settings/goal-copy";
import SettingsRow from "@/components/settings/SettingsRow";
import { CAPTION } from "@/components/settings/settings-styles";
import { useOpenRows } from "@/components/settings/use-open-rows";
import type { ProfilePatch } from "@/components/settings/profile-write";
import { useSettingsController } from "@/components/settings/use-settings-controller";
import { useSettingsWrite } from "@/components/settings/use-settings-write";
import ActionFeedbackToast, { type ActionFeedbackPhase } from "@/components/ui/ActionFeedback";
import CardFrame from "@/components/ui/CardFrame";
import PageTitle from "@/components/ui/PageTitle";
import { COMPANION_UI_ENABLED } from "@/lib/today/companion-ui";

const ROWS = ["goal", "look"] as const;
const FACE: Partial<Record<ActionFeedbackPhase, Expression>> = { pending: "act", success: "done", failed: "error" };

export default function AgentPage() {
  const state = useSettingsController({ health: false }), row = useOpenRows(state !== null, ROWS);
  const { skin, look, failed, choose } = useAppearanceChoice();
  // The goal shows at the tap. Once every tap has settled, the saved goal shows again, so a refused one goes back.
  const [tapped, setTapped] = useState<GoalChoice | null>(null), inFlight = useRef(0);
  const { feedback, write } = useSettingsWrite(async (patch: ProfilePatch) => {
    try { await state?.writeProfile(patch); } finally { if ((inFlight.current -= 1) === 0) setTapped(null); }
  }, { queue: false });
  if (!state) return null;
  const saved = state.settings, settings = tapped ? { ...saved, ...tapped } : saved, rate = settings.goalRateBpWeek ?? null;
  const pick = (next: GoalChoice) => {
    inFlight.current += 1; setTapped(next);
    write(next);
  };
  const outcome = rate ? rateOutcome(settings) : undefined;
  const pinned = saved.trainingKcal !== null || saved.restKcal !== null;
  // A hold is about the person, not about one goal, so it counts for a goal that is still being saved too.
  const held = paceHeld(saved);
  const note = pinned ? "The calories you set yourself stay the same. You can reset them in Settings, under Body & targets."
    : held ? (rate ? PACE_HELD_NOTE : null)
    : outcome && rate ? rateClampCopy(outcome, rate) : null;
  // The numbers come from the plan that was saved with the goal, so a goal that is still being saved is named without them.
  const plan = tapped ? null : saved.activeTargetProfile;
  return <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-8">
    <PageTitle title="Your agent" back={{ href: "/settings", label: "Settings" }} />
    <ActionFeedbackToast notice={feedback.notice ?? (state.saveError ? { tone: "error", message: state.saveError } : null)}
      onDismiss={() => { feedback.dismiss(); state.clearSaveError(); }} />
    <CardFrame tone="ink">
      <AgentStage skin={skin} look={look} failed={failed} onChange={choose} state={FACE[feedback.phase]}
        line={agentLine(settings.goal, plan?.training.kcal ?? null, plan?.rest.kcal ?? null)} />
      <div className="flex flex-col">
        <SettingsRow {...row("goal")} title="Its goal for you" summary={goalSummary(settings, held)}>
          <GoalPicker goal={settings.goal ?? null} rate={rate} held={held} note={note} onChange={pick} />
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
