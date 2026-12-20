"use client";
import { useEffect, useState } from "react";
import { slotForNow } from "@/lib/capture/presentation";
import { LOG_QUEUED_EVENT } from "@/lib/log-commit-client";
import { remainingMacros } from "@/lib/recipes-hub/hub";
import { resolveDay } from "@/lib/resolve";
import { loadStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { Macros, SlotId } from "@/lib/types";

export type HubDay = { date: string; remaining: Macros | null; slot: SlotId; time: string; label: string };
export const HUB_DAY_EVENTS = [SYNCED_EVENT, LOG_QUEUED_EVENT, "recipe-plan-accepted", "focus"] as const;
const localToday = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
const minOf = (t: string) => { const [h, m] = t.split(":").map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null; };

export function readHubDay(now = new Date()): HubDay {
  const date = localToday(now); const day = resolveDay(loadStore(), date);
  const slot = slotForNow(day.slots, now.getHours() * 60 + now.getMinutes());
  const row = day.slots.find((e) => e.slot === slot);
  const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  return { date, remaining: remainingMacros(day), slot, time: row?.time ?? time, label: row?.label ?? "this meal" };
}
export function msToNextSlot(slots: readonly { time: string }[], now = new Date()): number {
  const cur = now.getHours() * 60 + now.getMinutes();
  const starts = slots.map((e) => minOf(e.time)).filter((m): m is number => m !== null && m > cur);
  const at = new Date(now); at.setHours(0, starts.length ? Math.min(...starts) : 1440, 0, 0);
  return Math.max(1000, at.getTime() - now.getTime());
}
/** Tracks today's remaining macros and active meal slot, refreshing on events and slot boundaries. */
export function useHubDay(): HubDay {
  const [day, setDay] = useState<HubDay>(() => readHubDay());
  useEffect(() => {
    const read = () => setDay(readHubDay());
    for (const n of HUB_DAY_EVENTS) window.addEventListener(n, read);
    return () => { for (const n of HUB_DAY_EVENTS) window.removeEventListener(n, read); };
  }, []);
  useEffect(() => {
    let slots: readonly { time: string }[] = [];
    try { slots = resolveDay(loadStore(), localToday()).slots; } catch { /* empty */ }
    const timer = window.setTimeout(() => setDay(readHubDay()), msToNextSlot(slots));
    return () => window.clearTimeout(timer);
  }, [day]);
  return day;
}
