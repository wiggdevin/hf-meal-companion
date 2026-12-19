"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { currentAccountOrNull } from "@/lib/device/account";

type ReminderMeal = { number: number; time: string };
export type MealReminderMessage = { request: string; account: string; ask?: boolean; meals?: ReminderMeal[] };
type ReminderAnswer = {
  request: string; ok: boolean; permission: "notAsked" | "allowed" | "denied"; zone: string; pending: number; meals: ReminderMeal[];
};
type Action = "get" | "set" | "clear";
const noop = () => () => {}, key = (ms: ReminderMeal[]) => ms.map((m) => `${m.number}@${m.time}`).join(",");
const isOn = (a: ReminderAnswer | null) => a?.permission === "allowed" && a.meals.length > 0;
export const useHasMealReminders = () => useSyncExternalStore(noop, () => {
  const b = window.jadasNative;
  return typeof b?.getMealReminders === "function" && typeof b.setMealReminders === "function" && typeof b.clearMealReminders === "function";
}, () => false);

export function useMealReminders(meals: ReminderMeal[]) {
  const [answer, setAnswer] = useState<(ReminderAnswer & { action: Action }) | null>(null);
  const [tapped, setTapped] = useState<"set" | "clear" | null>(null), [silent, setSilent] = useState(false);
  const last = useRef<{ request: string; action: Action; open: boolean }>({ request: "", action: "get", open: false });
  const asked = useRef<string | null>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const send = useCallback((action: Action, extra: Partial<MealReminderMessage> = {}) => {
    const request = `${Date.now()}-${Math.random()}`, msg = { ...extra, request, account: currentAccountOrNull()?.userId ?? "" };
    last.current = { request, action, open: true }; clearTimeout(timer.current);
    if (action !== "get") timer.current = setTimeout(() => { last.current.open = false; setTapped(null); setSilent(true); }, 60_000);
    const b = window.jadasNative;
    if (action === "get") b?.getMealReminders?.(msg);
    else if (action === "set") b?.setMealReminders?.(msg); else b?.clearMealReminders?.(msg);
  }, []);
  useEffect(() => {
    const onAnswer = (e: Event) => {
      const next = (e as CustomEvent<ReminderAnswer>).detail; if (next.request !== last.current.request) return;
      clearTimeout(timer.current); last.current.open = false;
      if (!isOn(next)) asked.current = null; else if (last.current.action !== "set") asked.current = key(next.meals);
      setAnswer({ ...next, action: last.current.action }); setTapped(null); setSilent(false);
    };
    const onVisible = () => { if (document.visibilityState === "visible" && !(last.current.open && last.current.action !== "get")) send("get"); };
    window.addEventListener("jados:meal-reminders", onAnswer); document.addEventListener("visibilitychange", onVisible); send("get");
    return () => { clearTimeout(timer.current); window.removeEventListener("jados:meal-reminders", onAnswer); document.removeEventListener("visibilitychange", onVisible); };
  }, [send]);
  const wanted = key(meals);
  useEffect(() => { if (asked.current !== null && asked.current !== wanted) { asked.current = wanted; send("set", { ask: false, meals }); } },
    [answer, wanted, meals, send]);
  return {
    answer, on: isOn(answer), tapped, silent,
    turnOn: () => { asked.current = wanted; setTapped("set"); setSilent(false); send("set", { ask: true, meals }); },
    turnOff: () => { asked.current = null; setTapped("clear"); setSilent(false); send("clear"); },
  };
}
