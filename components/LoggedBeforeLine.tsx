"use client";

import { useMemo } from "react";
import { loggedBefore } from "@/lib/log/recent-meals";
import { loadStore } from "@/lib/store";

const shortDay = (iso: string) => {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

export default function LoggedBeforeLine({ refs }: { refs: readonly (string | null)[] }) {
  const key = refs.join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const before = useMemo(() => loggedBefore(loadStore().days, refs), [key]);
  return before ? <p className="m-0 text-caption text-graphite" data-logged-before="">You logged this before, on {shortDay(before.date)}.</p> : null;
}
