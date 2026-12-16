/**
 * Wave 1 test host for Lane 3 UI tests. Mounts the real Lane 3 components (StrengthProgram,
 * EndurancePlan, RunForm, RideHint, LiveRun, DetailsForm, SessionHeader) over the real
 * useTrainingStore + sessions-client + IndexedDB + route handlers while AccountTraining.tsx
 * stays untouched until Lane 6 wires the shared integration seam.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import EndurancePlan from "@/components/training/EndurancePlan";
import RecentSessions from "@/components/training/RecentSessions";
import RideHint from "@/components/training/RideHint";
import RunForm from "@/components/training/RunForm";
import SessionView from "@/components/training/SessionView";
import StrengthProgram from "@/components/training/StrengthProgram";
import { isLive, type DistanceKind, type Refusal, type TrainingClient } from "@/components/training/store";
import { useTrainingStore } from "@/components/training/useTrainingStore";
import { markAccountReady, type AccountHandle } from "@/lib/device/account";
import * as trainingClient from "@/lib/training/sessions-client";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import { useOnline } from "@/lib/use-online";
import { h, pickUp } from "./training-devices";

function shownSession(sessions: LocalTrainingSession[], chosen: string | null): LocalTrainingSession | null {
  const open = sessions.filter((s) => s.session.status !== "discarded");
  const live = open.filter((s) => isLive(s.session));
  return open.find((s) => s.session.id === chosen) ?? live.find((s) => s.blocked === "active_session") ?? live[0] ?? null;
}

function Lane3TrainingHost({ handle, client }: { handle: AccountHandle; client: TrainingClient }) {
  const { store, view } = useTrainingStore(handle, client);
  const [chosen, setChosen] = useState<string | null>(null);
  const [logging, setLogging] = useState<DistanceKind | null>(null);
  const [refusal, setRefusal] = useState<Refusal>(null);
  const logRun = useRef<HTMLButtonElement>(null);
  const logRide = useRef<HTMLButtonElement>(null);
  const wasLogging = useRef<DistanceKind | null>(null);
  const online = useOnline();

  useEffect(() => {
    if (wasLogging.current && !logging) (wasLogging.current === "ride" ? logRide : logRun).current?.focus();
    wasLogging.current = logging;
  }, [logging]);

  const sessions = view.sessions ?? [];
  const shown = shownSession(sessions, chosen);
  const live = shown !== null && isLive(shown.session);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const open = async (id: string) => {
    const failed = await store.open(id);
    if (failed === null) { setChosen(id); store.dismissEnded(id); setLogging(null); }
  };

  if (view.sessions === null) return null;
  return <section aria-label="Training sessions" className="flex flex-col gap-4">
    {shown !== null && <SessionView key={shown.session.id} store={store} held={shown}
      onFinished={() => setChosen(shown.session.id)} onDiscarded={() => setChosen(null)} onClose={() => setChosen(null)} />}
    {shown !== null && shown.sync === "synced" && <p className="m-0 text-caption text-muted">Saved to your account.</p>}
    {shown !== null && shown.sync !== "synced" && shown.sync !== "conflict" && <p className="m-0 text-caption text-muted">
      {online ? "Saved on this phone. Not sent to your account yet." : "You are offline. Saved on this phone, and sent when you are back online."}
    </p>}

    {shown === null && logging && <RunForm kind={logging} store={store} tz={tz}
      onLogged={() => setLogging(null)} onCancel={() => setLogging(null)} />}
    {shown === null && !logging && <CardFrame as="section" title="Train now" meta="No watch needed">
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => { void store.start("lift", tz, null).then(setRefusal); }}>Start lift</Button>
        <Button ref={logRun} variant="secondary" onClick={() => setLogging("run")}>Log run</Button>
        <Button variant="secondary" onClick={() => { void store.start("ride", tz, null).then(setRefusal); }}>Start ride</Button>
        <Button ref={logRide} variant="secondary" onClick={() => setLogging("ride")}>Log ride</Button>
      </div>
      <RideHint />
      {refusal && <p role="alert" className="m-0 text-caption text-alert">{refusal.message}</p>}
    </CardFrame>}
    <div hidden={shown !== null || logging !== null}>
      <div className="flex flex-col gap-4">
        <StrengthProgram store={store} tz={tz} />
        <EndurancePlan store={store} tz={tz} />
      </div>
    </div>
    {!live && <RecentSessions view={view} onOpen={(id) => { void open(id); }} onRetry={() => { void store.sync(true); }} />}
  </section>;
}

export async function openLane3Train(): Promise<void> {
  markAccountReady(h);
  render(<Lane3TrainingHost key={`${h.userId}:${h.epoch}`} handle={h} client={trainingClient} />);
  await screen.findByRole("region", { name: "Training sessions" });
}

export async function reopenLane3(device: "phone" | "tablet" = "phone", userId?: string): Promise<void> {
  cleanup();
  await pickUp(device, userId);
  await openLane3Train();
}
