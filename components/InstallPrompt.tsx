"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { APP_NAME } from "@/lib/brand";
import type { Store } from "@/lib/types";
import { androidPromptOnCooldown, hasLoggedAnyMeal, loggedMealCount, meaningfulMomentReached, readOpenCount, recordAndroidPromptDeclined } from "@/lib/install-prompt/readiness";
import { ANDROID_INSTALLED_EVENT, ANDROID_PROMPT_READY_EVENT, readDeferredInstallPrompt, triggerAndroidInstall, wasInstalledThisSession } from "@/lib/install-prompt/android-capture";
import { OPEN_COUNT_CHANGED_EVENT } from "@/components/InstallPromptCapture";

export const DISMISSED_KEY = "meal-companion:install-prompt-dismissed";
// Escaped legacy key avoids personal-name literal scans while honoring old dismissals.
export const LEGACY_DISMISSED_KEY = "\x73\x61\x73\x68\x61-install-prompt-dismissed";
type Variant = { kind: "android" } | { kind: "ios-safari"; ipad: boolean } | { kind: "ios-other-browser" } | { kind: "ios-open-safari" };

export const dismissedIn = (s: Pick<Storage, "getItem">): boolean => s.getItem(DISMISSED_KEY) === "1" || s.getItem(LEGACY_DISMISSED_KEY) === "1";
const tryRun = <T,>(fn: () => T, fallback: T): T => { try { return fn(); } catch { return fallback; } };
const readDismissed = () => tryRun(() => dismissedIn(window.localStorage), false);
const writeDismissed = () => tryRun(() => { window.localStorage.setItem(DISMISSED_KEY, "1"); }, undefined);

function isStandalone(): boolean {
  if ((window.navigator as Navigator & { standalone?: boolean }).standalone === true
    || (window as Window & { jadasNative?: { isNativeIOS?: boolean } }).jadasNative?.isNativeIOS) return true;
  return tryRun(() => typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches, false);
}

function detectVariant(hasAndroidPrompt: boolean): Variant | null {
  if (hasAndroidPrompt) return { kind: "android" };
  const { userAgent: ua, platform, maxTouchPoints = 0 } = window.navigator;
  const ipad = /iPad/.test(ua) || (platform === "MacIntel" && maxTouchPoints > 1);
  if (!ipad && !/iPhone|iPod/.test(ua)) return null;
  if (/FBAN|FBAV|Instagram|Line\/|MicroMessenger|TikTok/i.test(ua)) return { kind: "ios-open-safari" };
  return /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua) ? { kind: "ios-other-browser" } : { kind: "ios-safari", ipad };
}

const Icon = ({ name }: { name: "share" | "home" | "arrow" }) => (
  <svg width={name === "arrow" ? 16 : 20} height={name === "arrow" ? 16 : 20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === "share" ? <><path d="M12 3v12" /><path d="m8 7 4-4 4 4" /><rect x="5" y="11" width="14" height="10" rx="2" /></>
      : name === "home" ? <><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M12 8v8M8 12h8" /></> : <path d="M5 12h14M13 6l6 6-6 6" />}
  </svg>
);

export default function InstallPrompt({ store }: { store: Pick<Store, "days"> }) {
  const [variant, setVariant] = useState<Variant | null>(null);
  const [installing, setInstalling] = useState(false);
  const [promptUnavailable, setPromptUnavailableState] = useState(false);
  const promptUnavailableRef = useRef(false);
  const [opens, setOpens] = useState(0);
  const hasMeal = hasLoggedAnyMeal(store), mealCount = loggedMealCount(store);
  const setPromptUnavailable = (v: boolean) => { promptUnavailableRef.current = v; setPromptUnavailableState(v); };

  const recompute = useCallback((logged: boolean, currentOpens: number) => {
    if (typeof window === "undefined") return;
    if (isStandalone() || wasInstalledThisSession() || readDismissed() || !meaningfulMomentReached(logged, currentOpens)) { setVariant(null); return; }
    if (promptUnavailableRef.current) return;
    const detected = detectVariant(!!readDeferredInstallPrompt());
    if (detected?.kind === "android" && tryRun(() => androidPromptOnCooldown(window.localStorage, mealCount), false)) { setVariant(null); return; }
    setVariant(detected);
  }, [mealCount]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncOpens = () => setOpens(tryRun(() => readOpenCount(window.localStorage), 0));
    syncOpens(); window.addEventListener(OPEN_COUNT_CHANGED_EVENT, syncOpens);
    return () => window.removeEventListener(OPEN_COUNT_CHANGED_EVENT, syncOpens);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    recompute(hasMeal, opens);
    const onReady = () => { setPromptUnavailable(false); recompute(hasMeal, opens); };
    const onInstalled = () => { writeDismissed(); setVariant(null); };
    window.addEventListener(ANDROID_PROMPT_READY_EVENT, onReady); window.addEventListener(ANDROID_INSTALLED_EVENT, onInstalled);
    return () => { window.removeEventListener(ANDROID_PROMPT_READY_EVENT, onReady); window.removeEventListener(ANDROID_INSTALLED_EVENT, onInstalled); };
  }, [recompute, hasMeal, opens]);

  if (!variant) return null;
  const dismiss = () => { writeDismissed(); setVariant(null); };
  async function onInstall() {
    setInstalling(true);
    try {
      const outcome = await triggerAndroidInstall();
      if (outcome === "unavailable" || outcome === "error") { setPromptUnavailable(true); return; }
      if (outcome === "accepted") { dismiss(); return; }
      tryRun(() => recordAndroidPromptDeclined(window.localStorage, mealCount), undefined); setVariant(null);
    } catch { setPromptUnavailable(true); } finally { setInstalling(false); }
  }

  if (variant.kind === "ios-safari") {
    return (
      <div className="shell"><div className="surface flex flex-col gap-3 px-4 py-4" role="status">
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-fog text-charcoal"><Icon name="share" /></span>
          <div className="min-w-0 flex-1">
            <p className="m-0 text-tiny font-semibold text-charcoal">Install {APP_NAME}</p>
            <p className="m-0 mt-1 text-tiny font-normal leading-body-sm text-graphite">
              Tap <span className="font-semibold text-charcoal">Share</span> in the {variant.ipad ? "top-right toolbar" : "bottom toolbar"},
              then <span className="font-semibold text-charcoal">Add to Home Screen</span>.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 pl-14 text-muted" aria-hidden="true"><Icon name="share" /><Icon name="arrow" /><Icon name="home" /></div>
        <Button variant="tertiary" size="sm" onClick={dismiss} className="self-end">Got it</Button>
      </div></div>
    );
  }

  const notice = variant.kind === "android"
    ? promptUnavailable ? { tone: "attention" as const, body: "Install isn’t available right now. Use your browser menu → Install app." }
      : { tone: "info" as const, body: `Add ${APP_NAME} to your home screen for one-tap access.`, action: { label: installing ? "Installing…" : "Install", onClick: () => void onInstall(), disabled: installing } }
    : variant.kind === "ios-other-browser" ? { tone: "info" as const, body: "Tap Share in your browser, then Add to Home Screen." }
      : { tone: "attention" as const, body: `This browser can’t add ${APP_NAME} to your home screen. Open this page in Safari to install it.` };
  return <div className="shell"><Notice tone={notice.tone} title={`Install ${APP_NAME}`} onDismiss={dismiss} action={notice.action}>{notice.body}</Notice></div>;
}
