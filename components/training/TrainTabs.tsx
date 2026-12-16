"use client";

import Segmented, { tabId } from "@/components/ui/Segmented";
import type { AccountHandle } from "@/lib/device/account";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import type { Equipment } from "@/lib/training/strength-program";
import type { ProgramDayDoc, ProgramDoc } from "@/lib/training/program-builder";
import ActivityShares from "./ActivityShares";
import EndurancePlan from "./EndurancePlan";
import NutritionReview from "./NutritionReview";
import PrivateTracks from "./PrivateTracks";
import ProgramLibrary from "./ProgramLibrary";
import RecentSessions from "./RecentSessions";
import Routines from "./Routines";
import StrengthProgram from "./StrengthProgram";
import type { TrainingStore, TrainingView } from "./store";
import TrainingInsights from "./TrainingInsights";

export type TrainTab = "programs" | "routines" | "endurance" | "history";

const TAB_OPTIONS: { value: TrainTab; label: string }[] = [
  { value: "programs", label: "Programs" },
  { value: "routines", label: "Routines" },
  { value: "endurance", label: "Runs & rides" },
  { value: "history", label: "History" },
];

export type TrainTabsProps = {
  h: AccountHandle;
  store: TrainingStore;
  view: TrainingView;
  tz: string;
  unit: DistanceUnit;
  activeTab: TrainTab;
  hidden?: boolean;
  onTabChange: (tab: TrainTab) => void;
  activeProgram: ProgramDoc | null;
  onOpenBuilder: () => void;
  onProgramCommitted: (doc: ProgramDoc) => void;
  onStartProgramDay: (day: ProgramDayDoc, equipment: Equipment) => void;
  onOpenSession: (id: string) => void;
  onRetryRecent: () => void;
};

/**
 * Secondary segmented navigation for `/train` (Blueprint §2.2):
 * `Programs | Routines | Runs & rides | History`. Only the selected panel renders.
 */
export default function TrainTabs({
  h,
  store,
  view,
  tz,
  unit,
  activeTab,
  hidden = false,
  onTabChange,
  activeProgram,
  onOpenBuilder,
  onProgramCommitted,
  onStartProgramDay,
  onOpenSession,
  onRetryRecent,
}: TrainTabsProps) {
  const panelId = "train-tab-panel";

  return (
    <div className="flex flex-col gap-4">
      <Segmented
        label="Training sections"
        options={TAB_OPTIONS}
        value={activeTab}
        onChange={onTabChange}
        panel={panelId}
      />

      <div id={panelId} role="tabpanel" aria-labelledby={tabId(activeTab)} className="flex flex-col gap-4">
        {activeTab === "programs" && (
          <>
            {!hidden && (
              <ProgramLibrary
                h={h}
                activeProgram={activeProgram}
                onOpenBuilder={onOpenBuilder}
                onProgramCommitted={onProgramCommitted}
                onStartDay={onStartProgramDay}
              />
            )}
            <div className="flex flex-col gap-1">
              <p className="train-mono-overline m-0">Strength program (on this device)</p>
              <StrengthProgram store={store} tz={tz} />
            </div>
          </>
        )}

        {activeTab === "routines" && (
          <Routines store={store} tz={tz} />
        )}

        {activeTab === "endurance" && (
          <>
            <EndurancePlan store={store} tz={tz} />
            <PrivateTracks h={h} />
            <ActivityShares h={h} />
          </>
        )}

        {activeTab === "history" && (
          <>
            <TrainingInsights view={view} unit={unit} />
            <RecentSessions view={view} onOpen={onOpenSession} onRetry={onRetryRecent} />
            <NutritionReview h={h} />
          </>
        )}
      </div>
    </div>
  );
}
