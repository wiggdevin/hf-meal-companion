"use client";

import type { ReactNode } from "react";
import { APP_NAME } from "@/lib/brand";
import HfLogo from "@/components/brand/HfLogo";
import Button, { buttonClasses } from "@/components/ui/Button";

export const GateShell = ({ body, children }: { body: string; children?: ReactNode }) => (
  <main aria-busy={children === undefined} className="flex min-h-dvh items-center justify-center bg-paper px-5 text-charcoal">
    <div className="shell w-full max-w-sm">
      <div className="surface flex flex-col gap-3.5 p-6">
        <HfLogo variant="horizontal" tone="light" height={26} />
        <p className="m-0 text-caption font-normal text-graphite">{body}</p>
        {children}
      </div>
    </div>
  </main>
);

export const UnsavedChangesCard = ({ onRetry }: { onRetry: () => void }) => (
  <GateShell body="Changes on this phone could not be saved yet. Free up some space on this phone, then tap Retry.">
    <Button variant="primary" size="lg" block className="mt-2" onClick={onRetry}>Retry</Button>
  </GateShell>
);

export const OtherTabCard = ({ waiting, onUseHere }: { waiting: boolean; onUseHere: () => void }) => (
  <GateShell body={waiting ? "Waiting for the other tab to save…" : `${APP_NAME} is open in another tab.`}>
    {waiting ? null : <Button variant="primary" size="lg" block className="mt-2" onClick={onUseHere}>Use here</Button>}
  </GateShell>
);

export const SignedOutCard = ({ href }: { href: string }) => (
  <main className="flex min-h-dvh items-center justify-center bg-paper px-5 text-charcoal">
    <div className="shell w-full max-w-sm">
      <div className="surface flex flex-col gap-3.5 p-6">
        <h1 className=" text-heading-sm font-medium text-charcoal">Signed out</h1>
        <p className="text-caption font-normal text-graphite">Your session ended. Sign in again and everything comes back.</p>
        <a href={href} className={buttonClasses({ variant: "primary", size: "lg", block: true, className: "mt-2" })}>Sign in</a>
      </div>
    </div>
  </main>
);
