"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import { currentAccountOrNull } from "@/lib/device/account";

const SIGN_OUT_FAILED = "Sign out did not finish. Some changes may not be synced yet. They stay on this phone.";

export type OnboardingSignOutState = {
  notice: string | null;
  busy: boolean;
  trigger: () => Promise<void>;
};

/**
 * Quiet sign-out for first-run onboarding flows (JA-011), using the same
 * unsent-work check and reload-boundary departure as Settings' `SignOutCard`
 * (`signOutNotice` -> `signOutHere`). Local account data and per-account
 * onboarding drafts stay scoped to that account on this device and never leak
 * to another account signing in next.
 */
export function useOnboardingSignOut(disabled = false): OnboardingSignOutState {
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const trigger = async (): Promise<void> => {
    if (busy || disabled) return;
    const h = currentAccountOrNull();
    if (h === null) return;
    setBusy(true);
    try {
      const { signOutHere, signOutNotice } = await import("@/lib/device/sign-out");
      if (notice === null) {
        const text = await signOutNotice(h.userId);
        if (text !== null) { setNotice(text); setBusy(false); return; }
      }
      const { browserClient } = await import("@/lib/supabase/client");
      const phase = await signOutHere(browserClient().auth, h.userId);
      if (phase !== "leaving") setBusy(false);
    } catch {
      setNotice(SIGN_OUT_FAILED);
      setBusy(false);
    }
  };

  return { notice, busy, trigger };
}

export function OnboardingSignOutButton({ state, disabled = false }: {
  state: OnboardingSignOutState;
  disabled?: boolean;
}) {
  const armed = state.notice !== null;
  return (
    <Button
      type="button"
      variant={armed ? "danger" : "ghost"}
      size="sm"
      className="min-h-11 min-w-11 shrink-0"
      disabled={state.busy || disabled}
      aria-busy={state.busy || undefined}
      data-armed={armed ? "true" : undefined}
      onClick={() => { void state.trigger(); }}
    >
      {armed ? "Sign out anyway" : "Sign out"}
    </Button>
  );
}

export function OnboardingSignOutNotice({ notice, className = "" }: {
  notice: string | null;
  className?: string;
}) {
  if (!notice) return null;
  return (
    <p role="status" className={`m-0 text-caption text-graphite ${className}`.trim()}>
      {notice}
    </p>
  );
}
