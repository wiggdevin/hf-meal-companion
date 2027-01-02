"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import ConversationalOnboarding from "@/components/Onboarding/ConversationalOnboarding";
import OnboardingErrorBoundary from "@/components/Onboarding/OnboardingErrorBoundary";
import { onAccountGone, onAccountReady } from "@/lib/device/account";
import type { Settings } from "@/lib/types";

const ManualOnboardingFlow = dynamic(() => import("@/components/Onboarding/OnboardingFlow"), { ssr: false });

/** Real `/onboarding` entry: conversational guide by default with an accessible manual form escape hatch. */
export default function OnboardingRouteShell({ forceManual = false }: { forceManual?: boolean }) {
  const [manual, setManual] = useState(forceManual);
  const [manualSettings, setManualSettings] = useState<Settings | undefined>(undefined);

  useEffect(() => {
    let epoch: number | null = null;
    const offReady = onAccountReady((h) => {
      if (epoch !== null && h.epoch !== epoch) { setManual(forceManual); setManualSettings(undefined); }
      epoch = h.epoch;
    });
    const offGone = onAccountGone(() => { epoch = null; setManual(forceManual); setManualSettings(undefined); });
    return () => { offReady(); offGone(); };
  }, [forceManual]);

  if (manual) {
    return <div className="jados-setup"><ManualOnboardingFlow initial={0} initialSettings={manualSettings} /></div>;
  }
  return (
    <OnboardingErrorBoundary>
      <ConversationalOnboarding onManualForm={(settings) => { setManualSettings(settings); setManual(true); }} />
    </OnboardingErrorBoundary>
  );
}
