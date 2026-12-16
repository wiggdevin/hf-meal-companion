"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Button, CardFrame } from "@/components/ui";
import type { MealReminderMessage } from "@/components/settings/use-meal-reminders";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { sanitizeUserErrorMessage } from "@/lib/errors/user-message";

type NativeHealthDetail = {
  available?: boolean;
  authorized?: boolean;
  syncing?: boolean;
  status?: string | null;
  lastSync?: string | null;
};

type JadasNativeBridge = {
  isNativeIOS?: boolean;
  feedback?: (kind: "select" | "light") => void;
  showCookTimer?: (end: number, step: number, total: number) => void;
  hideCookTimer?: () => void;
  setLook?: (look: string) => void;
  authorizeHealth?: () => void;
  syncHealth?: () => void;
  getHealthStatus?: () => void;
  openNativeTools?: () => void;
  getMealReminders?: (message: MealReminderMessage) => void;
  setMealReminders?: (message: MealReminderMessage) => void;
  clearMealReminders?: (message: MealReminderMessage) => void;
};

declare global {
  interface Window {
    jadasNative?: JadasNativeBridge;
  }
}

const subscribeNoop = () => () => {};
const getClientNativeIOS = () => typeof window !== "undefined" && Boolean(window.jadasNative?.isNativeIOS);
const getServerNativeIOS = () => false;

export function useNativeHealth() {
  return useSyncExternalStore(subscribeNoop, getClientNativeIOS, getServerNativeIOS);
}

export default function NativeAppleHealthCard({ onSynced }: { onSynced?: () => void }) {
  const nativeReady = useNativeHealth();
  const [detail, setDetail] = useState<NativeHealthDetail>({});

  useEffect(() => {
    if (!nativeReady) return;

    const handleStatus = (event: Event) => {
      const custom = event as CustomEvent<NativeHealthDetail>;
      const next = custom.detail ?? {};
      setDetail(next);
      if (next.syncing === false && next.lastSync) {
        window.dispatchEvent(new Event(SYNCED_EVENT));
        onSynced?.();
      }
    };

    window.addEventListener("jadas:health-status", handleStatus);
    window.jadasNative?.getHealthStatus?.();
    return () => {
      window.removeEventListener("jadas:health-status", handleStatus);
    };
  }, [nativeReady, onSynced]);

  if (!nativeReady) return null;

  const statusLine = detail.syncing
    ? "Syncing workouts, sleep and movement from Apple Health…"
    : detail.status
      ? sanitizeUserErrorMessage(detail.status, {
          subject: "Apple Health",
          fallback: "Apple Health couldn't sync right now. Try again in a moment.",
        })
      : "Connect Apple Health to sync workouts, sleep, steps and weight automatically.";

  return (
    <CardFrame as="section" className="jados-health" size="sm" title="Apple Health" meta={detail.authorized ? "Connected" : "iPhone"}>
      <p className="m-0 text-body-sm text-graphite">{statusLine}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="primary"
          size="sm"
          disabled={Boolean(detail.syncing)}
          onClick={() => window.jadasNative?.authorizeHealth?.()}
        >
          {detail.authorized ? "Refresh permissions" : "Connect Apple Health"}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={Boolean(detail.syncing)}
          onClick={() => window.jadasNative?.syncHealth?.()}
        >
          {detail.syncing ? "Syncing…" : "Sync now"}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => window.jadasNative?.openNativeTools?.()}
        >
          Device tools
        </Button>
      </div>
    </CardFrame>
  );
}
