"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { SYNCED_EVENT } from "@/lib/sync/client";
import {
  accountDisposition, dismissOnboardingInvite, readAccountOnboardingRow, readOnboardingInviteDismissedAt,
  shouldShowOnboardingInvite, type AccountOnboardingClient, type LocalOnboardingState,
  type OnboardingDisposition, type ServerOnboardingRow,
} from "@/lib/profile/onboarding-state";
import { browserClient } from "@/lib/supabase/client";
import Button from "@/components/ui/Button";

const OnboardingFlow = dynamic(() => import("./OnboardingFlow"), { ssr: false });

export function OnboardingInviteCard({ onSetUp, onDismiss }: { onSetUp: () => void; onDismiss: () => void }) {
  return (
    <div className="shell">
      <div className="surface flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
        <p className="m-0 flex-1 text-tiny font-normal leading-body-sm text-graphite">
          Set up your profile so the coach can size your day — 2 minutes
        </p>
        <div className="flex shrink-0 gap-2">
          <Button className="flex-1 sm:flex-none" onClick={onSetUp}>Set up</Button>
          <Button variant="tertiary" className="flex-1 sm:flex-none" onClick={onDismiss}>Not now</Button>
        </div>
      </div>
    </div>
  );
}

/** `undefined` means a failed read (stays unresolved), never "none". */
export const inviteDisposition = (serverRow: ServerOnboardingRow | null | undefined): OnboardingDisposition | null =>
  (serverRow === undefined ? null : accountDisposition(serverRow));

export default function OnboardingInvite({ now }: { localState?: LocalOnboardingState; now: Date }) {
  const [dismissedAt, setDismissedAt] = useState(readOnboardingInviteDismissedAt);
  const [open, setOpen] = useState(false);
  const [disposition, setDisposition] = useState<OnboardingDisposition | null>(null);

  useEffect(() => {
    let live = true;
    const client = browserClient() as unknown as AccountOnboardingClient;
    void readAccountOnboardingRow(client).then((row) => { if (live) setDisposition(inviteDisposition(row)); });
    return () => { live = false; };
  }, []);

  if (disposition === null || !shouldShowOnboardingInvite(disposition, dismissedAt, now)) return null;
  return (
    <>
      <OnboardingInviteCard onSetUp={() => setOpen(true)} onDismiss={() => setDismissedAt(dismissOnboardingInvite(now))} />
      {open && <OnboardingFlow returnTo="/" onFinished={() => { setOpen(false); globalThis.dispatchEvent?.(new Event(SYNCED_EVENT)); }} />}
    </>
  );
}
