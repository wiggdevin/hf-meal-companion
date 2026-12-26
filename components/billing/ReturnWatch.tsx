"use client";

import { useEffect, useState, type ReactNode } from "react";
import { accountFetch, accountHandle, accountJson } from "@/lib/device/account";

export type ReturnView = "waiting" | "still" | "active" | "ending" | "grace" | "suspended" | "expired" | "free" | "signedOut" | "off" | "failed";
type Seen = { view: ReturnView; until?: string };

/** Pauses between reads, in seconds: about three minutes. The server works through payment news once a minute. */
const PAUSES = [2, 3, 5, 5, 10, 10, 15, 15, 20, 30, 30, 30];

async function look(): Promise<Seen> {
  try {
    const h = accountHandle();
    const res = await accountFetch(h, "/api/billing/membership", { cache: "no-store" }, { budget: "commit" });
    if (!res.ok) return { view: res.status === 401 ? "signedOut" : res.status === 404 ? "off" : "failed" };
    const { status, cancelAtPeriodEnd, effectiveUntil } = await accountJson<Record<string, unknown>>(h, res);
    if (status === "pending") return { view: "still" };
    if (status === "active" || status === "grace") return {
      view: status === "active" && cancelAtPeriodEnd === true ? "ending" : status,
      until: typeof effectiveUntil === "string" ? new Date(effectiveUntil).toLocaleDateString("en-US", { dateStyle: "long" }) : undefined,
    };
    if (status === "free" || status === "suspended" || status === "expired") return { view: status };
  } catch { /* Lost connection, or an answer that cannot be read. */ }
  return { view: "failed" };
}

/**
 * Asks the server until it gives a final answer, and shows the prepared text for it. The server reads several tables one
 * after the other, so a payment stored meanwhile can look like "free" or "paused" once: only access counts at once,
 * the others need the same answer twice in a row.
 */
export default function ReturnWatch({ views }: { views: Record<ReturnView, ReactNode> }) {
  const [{ view, until }, show] = useState<Seen>({ view: "waiting" });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>, left = false, tries = 0, last = "";
    const next = async () => {
      const seen = await look();
      if (left) return;
      const open = seen.view === "still" || seen.view === "failed";
      const final = /^(active|ending|grace|signedOut|off)$/.test(seen.view) || (!open && seen.view === last);
      last = seen.view;
      if (final || tries >= PAUSES.length) show(seen); else timer = setTimeout(next, PAUSES[tries++] * 1_000);
    };
    void next();
    return () => { left = true; clearTimeout(timer); };
  }, []);
  return <div role="status" aria-busy={view === "waiting"} className="flex flex-col gap-4">
    {views[view]}{until && <p className="m-0 px-1 text-caption text-muted">{view === "grace" ? "On" : "Paid"} until {until}</p>}
  </div>;
}
