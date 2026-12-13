"use client";

/**
 * Meal reminders the iPhone app holds (JA-008). The page asks through `window.jadasNative` and
 * shows only what iOS answers on `jados:meal-reminders`; it never assumes a tap worked. The native
 * half is `apple/MealCompanion/Apps/iOS/JADASWebShellView.swift` and `MealCore/MealReminders.swift`.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { currentAccountOrNull } from "@/lib/device/account";
import { onDeparturePhase } from "@/lib/device/departure";

export type ReminderMeal = { number: number; time: string };

/** One message to the iPhone app; it answers with the same `request`. */
export type MealReminderMessage = {
  request: string;
  account: string;
  /** True only for a tap: iOS may then show its permission prompt. */
  ask?: boolean;
  meals?: ReminderMeal[];
};

/** What iOS holds after a message. `ok` is false when the message did not do its job. */
type ReminderAnswer = {
  request: string;
  ok: boolean;
  permission: "notAsked" | "allowed" | "denied";
  zone: string;
  meals: ReminderMeal[];
};

type Action = "get" | "set" | "clear";

const ANSWER_EVENT = "jados:meal-reminders";
/** Long, because iOS answers a first "Turn on" only after the person answers its prompt. */
const ANSWER_MS = 60_000;

const noSubscription = () => () => {};
/** An older app build has the bridge but not these messages. */
const hasReminders = () => {
  const bridge = window.jadasNative;
  return typeof bridge?.getMealReminders === "function" && typeof bridge.setMealReminders === "function"
    && typeof bridge.clearMealReminders === "function";
};

const key = (meals: ReminderMeal[]) => meals.map((meal) => `${meal.number}@${meal.time}`).join(",");
const isOn = (answer: ReminderAnswer | null) => answer?.permission === "allowed" && answer.meals.length > 0;

/** True only inside an iPhone app build that has the reminder messages. */
export function useHasMealReminders(): boolean {
  return useSyncExternalStore(noSubscription, hasReminders, () => false);
}

export function useMealReminders(meals: ReminderMeal[]) {
  const [answer, setAnswer] = useState<(ReminderAnswer & { action: Action }) | null>(null);
  const [tapped, setTapped] = useState<"set" | "clear" | null>(null);
  const [silent, setSilent] = useState(false);
  /** The last message. Only its answer counts; `open` until it arrives. */
  const last = useRef<{ request: string; action: Action; open: boolean }>({ request: "", action: "get", open: false });
  /** The meals iOS was last asked to hold (null: none). */
  const asked = useRef<string | null>(null);
  const left = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const send = useCallback((action: Action, extra: Partial<MealReminderMessage> = {}) => {
    if (left.current) return;
    // Not `crypto.randomUUID`: a test server on the local network is not a secure context.
    const request = `${Date.now()}-${Math.random()}`;
    const message = { ...extra, request, account: currentAccountOrNull()?.userId ?? "" };
    last.current = { request, action, open: true };
    clearTimeout(timer.current);
    if (action !== "get") timer.current = setTimeout(() => {
      // Nothing waits any more, so a tap or a fresh look works. A late answer still counts.
      last.current.open = false;
      setTapped(null);
      setSilent(true);
    }, ANSWER_MS);
    const bridge = window.jadasNative;
    if (action === "get") bridge?.getMealReminders?.(message);
    else if (action === "set") bridge?.setMealReminders?.(message);
    else bridge?.clearMealReminders?.(message);
  }, []);

  useEffect(() => {
    const onAnswer = (event: Event) => {
      const next = (event as CustomEvent<ReminderAnswer>).detail;
      const { request, action } = last.current;
      if (next.request !== request) return;
      clearTimeout(timer.current);
      last.current.open = false;
      // After a set this stays what was asked for, so one change is never sent twice.
      if (!isOn(next)) asked.current = null;
      else if (action !== "set") asked.current = key(next.meals);
      setAnswer({ ...next, action });
      setTapped(null);
      setSilent(false);
    };
    // Back from iOS Settings or another time zone: ask again what iOS holds.
    const onVisible = () => {
      const busy = last.current.open && last.current.action !== "get";
      if (document.visibilityState === "visible" && !busy) send("get");
    };
    const stopDeparture = onDeparturePhase((phase) => {
      if (phase !== "leaving") return;
      send("clear");
      left.current = true;
    });
    window.addEventListener(ANSWER_EVENT, onAnswer);
    document.addEventListener("visibilitychange", onVisible);
    send("get");
    return () => {
      clearTimeout(timer.current);
      stopDeparture();
      window.removeEventListener(ANSWER_EVENT, onAnswer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [send]);

  // The plan's times changed while reminders are on (or being set): set the new ones.
  const wanted = key(meals);
  useEffect(() => {
    if (asked.current === null || asked.current === wanted) return;
    asked.current = wanted;
    send("set", { ask: false, meals });
  }, [answer, wanted, meals, send]);

  return {
    answer,
    on: isOn(answer),
    tapped,
    silent,
    turnOn: () => {
      asked.current = wanted;
      setTapped("set");
      setSilent(false);
      send("set", { ask: true, meals });
    },
    turnOff: () => {
      asked.current = null;
      setTapped("clear");
      setSilent(false);
      send("clear");
    },
  };
}
