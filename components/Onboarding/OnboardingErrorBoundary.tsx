"use client";

import dynamic from "next/dynamic";
import { Component, type ReactNode } from "react";
import { loadOnboardingDraft } from "@/components/Onboarding/v2/draft-store";
import { loadOnboardingSettings } from "@/lib/profile/onboarding-client";
import { defaultSettings } from "@/lib/store";
import type { Settings } from "@/lib/types";

const OnboardingFlow = dynamic(() => import("@/components/Onboarding/OnboardingFlow"), { ssr: false });

type State = { crashed: boolean; ready: boolean; initialSettings: Settings };

/** Recovers from render errors inside ConversationalOnboarding into OnboardingFlow with draft preserved. */
export default class OnboardingErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { crashed: false, ready: false, initialSettings: defaultSettings() };
  static getDerivedStateFromError(): Partial<State> { return { crashed: true }; }

  componentDidCatch(): void {
    loadOnboardingSettings().catch(() => null).then(async (base) => {
      const draft = await loadOnboardingDraft().catch(() => null);
      this.setState({ ready: true, initialSettings: { ...(base ?? defaultSettings()), ...draft?.settings } });
    });
  }

  render(): ReactNode {
    if (!this.state.crashed) return this.props.children;
    return this.state.ready ? <div className="jados-setup"><OnboardingFlow initial={0} initialSettings={this.state.initialSettings} /></div> : null;
  }
}
