"use client";
import { useEffect, useState } from "react";
import { todayIso } from "@/lib/settings/date";
import { msUntilNextLocalDay } from "@/lib/targets/day-roll";

/** The local date, moved on at midnight and on a return to the screen. */
export function useToday(): string {
  const [today, setToday] = useState(todayIso);
  useEffect(() => {
    let timer = 0;
    const look = () => { setToday(todayIso()); window.clearTimeout(timer); timer = window.setTimeout(look, msUntilNextLocalDay()); };
    look(); window.addEventListener("focus", look); document.addEventListener("visibilitychange", look);
    return () => { window.clearTimeout(timer); window.removeEventListener("focus", look); document.removeEventListener("visibilitychange", look); };
  }, []);
  return today;
}
