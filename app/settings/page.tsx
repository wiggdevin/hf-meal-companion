"use client";

import { useState } from "react";
import Household from "@/components/billing/Household";
import { useCapabilities } from "@/components/CapabilitiesProvider";
import HealthSourcesSheet from "@/components/HealthSources";
import ExportCard from "@/components/ExportCard";
import OnboardingFlow from "@/components/Onboarding/OnboardingFlow";
import { SyncCard, useSyncStatus } from "@/components/SyncStatus";
import TargetModeSheet from "@/components/TargetModeSheet";
import ActionRow from "@/components/settings/ActionRow";
import AgentCard from "@/components/settings/AgentCard";
import AiConnectorsSection from "@/components/settings/AiConnectorsSection";
import CoachMemorySection, { COACH_MEMORY_COPY } from "@/components/settings/CoachMemorySection";
import CuisinesSection from "@/components/settings/CuisinesSection";
import DeleteAccountCard from "@/components/settings/DeleteAccountCard";
import FeedbackCard from "@/components/settings/FeedbackCard";
import FoodWorldSection from "@/components/settings/FoodWorldSection";
import HealthConnectionsSection from "@/components/settings/HealthConnectionsSection";
import MacroList from "@/components/settings/MacroList";
import MembershipCard from "@/components/settings/MembershipCard";
import NoticeTurn, { SheetOpen } from "@/components/settings/NoticeTurn";
import OwnNumbers from "@/components/settings/OwnNumbers";
import RemindersRow from "@/components/settings/RemindersRow";
import ScheduleSection from "@/components/settings/ScheduleSection";
import SettingsRow from "@/components/settings/SettingsRow";
import SignOutCard from "@/components/settings/SignOutCard";
import SupportRow from "@/components/settings/SupportRow";
import TargetsSection from "@/components/settings/TargetsSection";
import WaterSection from "@/components/settings/WaterSection";
import { accountLine, connectionsLine, mealsLine, targetsLine } from "@/components/settings/row-copy";
import { useHasMealReminders } from "@/components/settings/use-meal-reminders";
import { useOpenRows } from "@/components/settings/use-open-rows";
import { useSettingsController } from "@/components/settings/use-settings-controller";
import HowItWorksCard from "@/components/tour/HowItWorksCard";
import ActionFeedbackToast from "@/components/ui/ActionFeedback";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import PageTitle from "@/components/ui/PageTitle";
import { isProfileComplete } from "@/lib/profile/energy";
import { isExistingAccount } from "@/lib/profile/onboarding-state";
import { SYNCED_EVENT } from "@/lib/sync/client";

const ROWS = ["goals", "schedule", "food", "coach-memory", "health", "account"] as const;

export default function SettingsPage() {
  const state = useSettingsController(), row = useOpenRows(state !== null, ROWS), sync = useSyncStatus(), reminders = useHasMealReminders();
  const [profileOpen, setProfileOpen] = useState(false), { membership, household, support } = useCapabilities();
  if (!state) return null;

  const { store, settings, daily, targetsStatus, trainingResolved: training, restResolved: rest, saveError, targetSheetOpen, targetInitial, floors } = state;
  const editProfile = () => setProfileOpen(true);
  const unfinished = (!settings.onboardedAt && isExistingAccount(store.firstOpenedAt)) || targetsStatus === "needs_profile"
    || !isProfileComplete(settings);
  // Sheets and notices are drawn here, outside the card: one inside it would be cut off by the cards below and by the dock.
  return <SheetOpen value={profileOpen || targetSheetOpen || state.bodySheetOpen}><main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-8">
    <PageTitle title="Settings" />
    {unfinished && <Button variant="primary" size="lg" block aria-haspopup="dialog" onClick={editProfile}>Finish your profile</Button>}
    <AgentCard goal={settings.goal} />
    <CardFrame><div className="flex flex-col">
      <SettingsRow {...row("goals")} divider={false} title="Body & targets" summary={targetsLine(targetsStatus, training, rest)}>
        {targetsStatus === "failed" && <Notice tone="error" title="Couldn’t load your targets — try again when you have a connection."
          action={{ label: "Try again", onClick: state.retryTargets }} />}
        {training && rest && <div className="grid grid-cols-2 gap-4">
          <MacroList eyebrow="Training day" macros={training} /><MacroList eyebrow="Rest day" macros={rest} /></div>}
        <TargetsSection settings={settings} onProfileChange={state.writeProfile} onEditDetails={editProfile} />
        {((training && rest) || state.anyPinned) && <OwnNumbers saving={state.targetsPending} pinned={state.anyPinned}
          onByMacro={state.canOpenTargets ? state.openTargetSheet : null} onReset={state.resetTargets} numbers={!training || !rest ? [] : [
            { label: "Training day", value: state.shownTrainingKcal ?? training.kcal, step: 50, unit: "kcal", caption: state.trainingCaption, onChange: state.setTrainingKcal },
            { label: "Rest day", value: state.shownRestKcal ?? rest.kcal, step: 50, unit: "kcal", caption: state.restCaption, onChange: state.setRestKcal },
            { label: "Protein", value: state.shownProteinG ?? training.protein, step: 5, unit: "g", caption: state.proteinCaption, onChange: state.setProteinG }]} />}
      </SettingsRow>
      {/* The reminders on the iPhone get the new meal times from in here, so it does not wait for a tap. */}
      <SettingsRow {...row("schedule")} title="Meals" summary={mealsLine(settings)} mounted={reminders}>
        <ScheduleSection shiftMinutes={settings.shiftMinutes} slotTimes={settings.slotTimes} timeZone={settings.timeZone}
          mealsPerDay={settings.mealsPerDay} activeTargetProfile={settings.activeTargetProfile} store={store}
          onMealsPerDayChange={state.setMealsPerDay} onShiftChange={state.setShiftMinutes} onSlotTimeChange={state.setSlotTime} />
      </SettingsRow>
      <SettingsRow {...row("food")} title="Food & water" summary="Your foods, cuisines and water goal">
        <ActionRow label="Your foods" detail="What you eat, what you avoid and your food rules" href="/foods" />
        <FoodWorldSection />
        <div className="flex flex-col">
          <Disclosure variant="row" divider heading={3} title="Cuisines, country and taste"><CuisinesSection settings={settings} /></Disclosure>
          <Disclosure variant="row" divider heading={3} title="Water"><WaterSection settings={settings} /></Disclosure>
        </div>
      </SettingsRow>
      <SettingsRow {...row("coach-memory")} title={COACH_MEMORY_COPY.title} summary={COACH_MEMORY_COPY.row}><CoachMemorySection /></SettingsRow>
      <SettingsRow {...row("health")} title="Connections" summary={connectionsLine(daily)}>
        <HealthConnectionsSection daily={daily} onManage={() => state.setBodySheetOpen(true)} />
        <ActionRow label="My routine" detail="Private results, recovery, training and shopping" href="/routine" />
        <AiConnectorsSection />
      </SettingsRow>
      <SettingsRow {...row("account")} title="Account" summary={accountLine(sync.state)}>
        <div className="flex flex-col divide-y divide-hairline">
          <SyncCard {...sync} /><ExportCard /><HowItWorksCard /><FeedbackCard />
          {support && <SupportRow />}
          <ActionRow label="Privacy and who handles your data" href="/privacy" />
          <SignOutCard /><DeleteAccountCard />
        </div>
      </SettingsRow>
      <RemindersRow />
    </div></CardFrame>
    {membership && <MembershipCard />}{household && <Household />}
    <NoticeTurn message={saveError}><ActionFeedbackToast notice={saveError ? { tone: "error", message: saveError } : null} onDismiss={state.clearSaveError} /></NoticeTurn>
    {state.bodySheetOpen && daily?.response && <HealthSourcesSheet sources={daily.response.sources}
      onClose={() => state.setBodySheetOpen(false)} onChanged={state.loadSources} />}
    {targetSheetOpen && targetInitial && floors && <TargetModeSheet initial={targetInitial} floors={floors} saveError={saveError}
      saving={state.targetSaving} onClose={state.closeTargetSheet} onSave={state.saveTargets} />}
    {profileOpen && <OnboardingFlow initial={0} returnTo="/settings" offerDevice={false}
      onFinished={() => { setProfileOpen(false); globalThis.dispatchEvent?.(new Event(SYNCED_EVENT)); state.retryTargets(); }} />}
  </main></SheetOpen>;
}
