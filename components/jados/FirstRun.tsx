"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { currentAccountOrNull, isCurrent, onAccountReady, onAccountGone } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { useAppearance } from "@/components/dash/use-appearance";
import CompanionFace from "@/components/dash/DashFace";
import {
  OnboardingSignOutButton, OnboardingSignOutNotice, useOnboardingSignOut,
} from "@/components/Onboarding/OnboardingSignOut";
import { Icon, Kit, Runner } from "./Kit";

const mark = { c: "pounce", b: "press", a: "breakaway" };
const checklist = [
  ["Basics", "Set your weekly training goal."],
  ["Foods", "Check your rules and pick favourites."],
  ["Profile", "Choose Health access and privacy."],
];

export function Splash({ compact = false }: { compact?: boolean }) {
  const { look } = useAppearance();
  return <Kit className={compact ? "compact-splash" : "setup-splash"}>
    <div className="splash">
      <Runner />
      {/* eslint-disable-next-line @next/next/no-img-element -- animated SVG wordmark */}
      <img className="wordArt" src={"/dash/" + mark[look] + ".svg"} alt="JADOS" />
      {!compact && <div className="splashFoot"><small>FOOD, FITNESS &amp; HEALTH</small><h2>Make it yours.</h2></div>}
    </div>
  </Kit>;
}

function subscribe(refresh: () => void) {
  const ready = onAccountReady(refresh);
  const gone = onAccountGone(refresh);
  return () => { ready(); gone(); };
}

/** Only the first-run route gets an intro. Editing a profile and resuming the standard form bypass it. */
export default function FirstRun({ children }: { children: ReactNode }) {
  // Account handles are newly allocated on each read. The epoch is the stable React snapshot.
  const epoch = useSyncExternalStore(subscribe, () => currentAccountOrNull()?.epoch, () => undefined);
  const owner = epoch === undefined ? null : currentAccountOrNull();
  const [finished, setFinished] = useState<number>();
  const [guide, setGuide] = useState<number>();
  const signOut = useOnboardingSignOut();
  const active = owner && finished !== owner.epoch && !readAccountItem(owner, "setup-intro")
    && !readAccountItem(owner, "onboarding-legacy-draft");
  if (!active) return <div className="jados-setup">{children}</div>;
  const second = guide === owner.epoch;
  return <main className="first-run matte">
    <h1 className="sr-only">JADOS Setup</h1>
    <Kit screen="setupPhone">
      <div key={String(second)} className={"setupStep " + (second ? "s1" : "s0")}>
        {second && <div className="setupTop"><button type="button" aria-label="Back" onClick={() => setGuide(undefined)}>
          <Icon name="back" /></button><b>Your setup</b><small>01</small></div>}
        <div className="setupScroll"><div className="stepContent">{second ? <>
          <div className="welcomeDash"><CompanionFace size={138} /></div>
          <h2>Hi, I’m Dash.</h2><p>I’ll help you build a plan. You choose what I can use.</p>
          {checklist.map(([name, desc], i) => <div className="checkItem" key={name}>
            <i>{i + 1}</i><div><b>{name}</b><span>{desc}</span></div>
          </div>)}
        </> : <>
          <Splash />
          <div className="benefits">
            <div><Icon name="foods" size={20} />Turn a post into dinner.</div>
            <div><Icon name="weight" size={20} />Build a week around your time.</div>
            <div><Icon name="group" size={20} />Choose what your circle sees.</div>
          </div>
        </>}</div></div>
        <div className="setupBottom">
          <button type="button" className="mainAction" disabled={signOut.busy} onClick={() => {
            if (!isCurrent(owner)) return;
            if (!second) { setGuide(owner.epoch); return; }
            writeAccountItem(owner, "setup-intro", "seen");
            setFinished(owner.epoch);
          }}>{second ? "Set my goal" : "Get started"} <Icon name="arrow" /></button>
          <small>Your settings can be changed later.</small>
          <OnboardingSignOutButton state={signOut} />
          <OnboardingSignOutNotice notice={signOut.notice} className="mt-1" />
        </div>
      </div>
    </Kit>
  </main>;
}
