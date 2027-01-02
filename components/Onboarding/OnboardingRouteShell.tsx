"use client";

import ManualOnboardingFlow from "@/components/Onboarding/OnboardingFlow";
import { useCallback, useEffect, useRef, useState } from "react";
import ConversationalOnboarding from "@/components/Onboarding/ConversationalOnboarding";
import OnboardingErrorBoundary from "@/components/Onboarding/OnboardingErrorBoundary";
import { onAccountGone, onAccountReady } from "@/lib/device/account";
import type { Settings } from "@/lib/types";

/** Each account starts with a fresh form. Guided setup is the default with a clear opt-out to the manual form. */
export default function OnboardingRouteShell({ forceManual = false, offerGuide = false }: { forceManual?: boolean; offerGuide?: boolean }) {
  const [owner, setOwner] = useState<number>();
  const [manual, setManual] = useState(forceManual || offerGuide);
  const [fromGuided, setFromGuided] = useState(false);
  const [manualSettings, setManualSettings] = useState<Settings | undefined>(undefined);
  const [guidedSeed, setGuidedSeed] = useState<Partial<Settings> | undefined>(undefined);
  const manualDraftRef = useRef<Partial<Settings> | undefined>(undefined);
  const noteManualDraft = useCallback((partial: Partial<Settings>) => { manualDraftRef.current = partial; }, []);

  useEffect(() => {
    let current: number | undefined;
    const offReady = onAccountReady((h) => {
      if (current === h.epoch) return;
      current = h.epoch;
      manualDraftRef.current = undefined;
      setOwner(h.epoch); setManual(forceManual || offerGuide); setFromGuided(false); setManualSettings(undefined); setGuidedSeed(undefined);
    });
    const offGone = onAccountGone(() => {
      current = undefined;
      manualDraftRef.current = undefined;
      setOwner(undefined); setManual(forceManual || offerGuide); setFromGuided(false); setManualSettings(undefined); setGuidedSeed(undefined);
    });
    return () => { offReady(); offGone(); };
  }, [forceManual, offerGuide]);

  if (manual) {
    return <div className="jados-setup">
      {!forceManual && (
        <button type="button" className="tap min-h-11 px-4 text-body font-semibold text-link underline underline-offset-2"
          onClick={() => {
            setGuidedSeed(manualDraftRef.current);
            setManual(false);
            setFromGuided(false);
            setManualSettings(undefined);
          }}>
          {fromGuided ? "Back to guided setup" : "Guide me · Start with one sentence"}
        </button>
      )}
      <ManualOnboardingFlow key={owner} initial={0} initialSettings={manualSettings} onDraftChange={noteManualDraft} />
    </div>;
  }
  return (
    <div className="jados-setup"><OnboardingErrorBoundary key={owner}>
      <ConversationalOnboarding
        seedSettings={guidedSeed}
        onManualForm={(settings) => {
          manualDraftRef.current = undefined;
          setFromGuided(true);
          setManualSettings(settings);
          setManual(true);
        }}
      />
    </OnboardingErrorBoundary></div>
  );
}
