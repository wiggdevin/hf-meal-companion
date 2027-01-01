"use client";

import Link from "next/link";
import { useState } from "react";
import { AnimatePresence, MotionConfig } from "motion/react";
import "@/app/jados-train.css";
import "@/app/jados-lift.css";
import "@/app/jados-voice.css";
import "@/app/jados-music.css";
import "@/app/jados-day.css";
import HealthSourcesSheet from "@/components/HealthSources";
import Notice from "@/components/ui/Notice";
import CardFrame from "@/components/ui/CardFrame";
import Disclosure from "@/components/ui/Disclosure";
import PageTitle from "@/components/ui/PageTitle";
import BodyDashboard, { type ProfileFailureProps } from "@/components/BodyDashboard";
import NativeAppleHealthCard from "@/components/body/NativeAppleHealthCard";
import HeaderAvatar from "@/components/HeaderAvatar";
import ProposalCard from "@/components/ProposalCard";
import OtherPlan from "@/components/training/OtherPlan";
import TrainingArea from "@/components/training/TrainingArea";
import { useNights } from "@/components/training/useNights";
import { useToday } from "@/components/training/useToday";
import { visibleProposal } from "@/lib/estimator-client";
import { useBodyDashboard } from "@/lib/health/body-page";


/** Training, and under it the body data, closed until it is asked for. `/body` opens with it open. */
export default function TrainView({ bodyOpen = false }: { bodyOpen?: boolean }) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const today = useToday();
  const { daily: state, chart, estimate, estimateStatus, retryEstimate, pendingProposal, profile, reload, onProposalDecided } = useBodyDashboard(today);
  const proposal = visibleProposal(pendingProposal);
  const slept = useNights(today, state !== null && !state.disabled);
  const week = chart.map((d) => ({ ...d, sleep_minutes: slept(d.local_date) ?? null })); // Never the row's own total: it can add up two nights.
  const unreachable = state !== null && !state.disabled && state.offline && state.response === null;
  const empty = state !== null && (state.disabled || state.response === null);
  const profileFailure: ProfileFailureProps = profile.status === "error" ? { profileFailed: true, onRetryProfile: profile.retry } : {};

  return (
    <MotionConfig reducedMotion="user">
      <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-8">
        <PageTitle title="Train" trailing={<HeaderAvatar />} />
        <Link href="/routine" className="tap surface flex min-h-11 flex-col gap-1 px-4 py-3">
          <span className="font-semibold text-charcoal">Your private routine</span>
          <span className="text-caption text-graphite">Import a plan, check recovery and review your sets.</span>
        </Link>
        <OtherPlan />
        <TrainingArea />
        {proposal && <ProposalCard proposal={proposal} offline={pendingProposal?.stale ?? false} asOf={pendingProposal?.stale ? pendingProposal.asOf : undefined} onDecided={onProposalDecided} />}
        <Disclosure title="Body and recovery" variant="row" divider defaultOpen={bodyOpen} bodyClassName="flex flex-col gap-4 pb-3 pt-1">
          <NativeAppleHealthCard />
          {state === null && <div className="shell" aria-hidden="true"><div className="surface h-80" /></div>}
          {unreachable && <Notice tone="attention" title="Couldn't reach the server"
            action={{ label: "Try again", onClick: () => { void reload(); } }}>
            Nothing has changed with your connected sources. Your body data shows here once you are back online.
          </Notice>}
          {!unreachable && empty && <CardFrame as="section" size="sm" title="Nothing here yet"
            meta="Body data turns on once you connect a source in Settings." />}
          {state !== null && !state.disabled && state.response !== null && (
            <BodyDashboard response={state.response} chart={week} fetchedAt={state.fetchedAt} offline={state.offline}
              estimate={estimate} estimateStatus={estimateStatus} onRetryEstimate={retryEstimate} profile={profile.state}
              {...profileFailure} onOpenSources={() => setSheetOpen(true)} />
          )}
        </Disclosure>
        <AnimatePresence>
          {sheetOpen && state?.response && (
            <HealthSourcesSheet sources={state.response.sources} onClose={() => setSheetOpen(false)} onChanged={() => { void reload(); }} />
          )}
        </AnimatePresence>
      </main>
    </MotionConfig>
  );
}
