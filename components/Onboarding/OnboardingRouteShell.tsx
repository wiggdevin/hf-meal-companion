"use client";

import ManualOnboardingFlow from "@/components/Onboarding/OnboardingFlow";
import { useEffect, useState } from "react";
import ConversationalOnboarding from "@/components/Onboarding/ConversationalOnboarding";
import OnboardingErrorBoundary from "@/components/Onboarding/OnboardingErrorBoundary";
import { onAccountGone, onAccountReady } from "@/lib/device/account";
import type { Settings } from "@/lib/types";

/** Each account starts with a fresh form. Only explicit answers cross between modes. */
export default function OnboardingRouteShell({ forceManual = false, offerGuide = false }: { forceManual?: boolean; offerGuide?: boolean }) {
  const [owner,setOwner] = useState<number>();
  const [manual, setManual] = useState(forceManual || offerGuide);
  const [manualSettings, setManualSettings] = useState<Settings | undefined>(undefined);

  useEffect(() => {

    let current: number | undefined;
    const offReady = onAccountReady((h) => {
      if(current===h.epoch)return;
      current=h.epoch;
      setOwner(h.epoch); setManual(forceManual || offerGuide); setManualSettings(undefined);

    });
    const offGone = onAccountGone(() => { current=undefined; setOwner(undefined); setManual(forceManual || offerGuide); setManualSettings(undefined); });
    return () => { offReady(); offGone(); };
  }, [forceManual, offerGuide]);

  if (manual) {
    return <div className="jados-setup">{offerGuide && !manualSettings && <button className="tap min-h-11 px-4 text-body font-semibold" onClick={()=>setManual(false)}>Guide me · Start with one sentence</button>}
      <ManualOnboardingFlow key={owner} initial={0} initialSettings={manualSettings} /></div>;
  }
  return (
    <div className="jados-setup"><OnboardingErrorBoundary key={owner}>
      <ConversationalOnboarding onManualForm={(settings) => { setManualSettings(settings); setManual(true); }} />
    </OnboardingErrorBoundary></div>
  );
}
