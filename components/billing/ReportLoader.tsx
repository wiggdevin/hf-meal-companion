"use client";

import { useEffect, useState, type ReactNode } from "react";
import { accountHandle, assertCurrent } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import { loadStore } from "@/lib/store";

/** Asks for the report of the account on this phone and shows what the server drew. An answer for another account is dropped. */
export default function ReportLoader({ read, failed }: {
  read: (userId: string, today: string, metric: boolean) => Promise<ReactNode>; failed: ReactNode;
}) {
  const [view, show] = useState<ReactNode>(null);
  useEffect(() => {
    let left = false;
    void (async () => {
      const h = accountHandle();
      const drawn = await read(h.userId, todayIso(), loadStore().settings.weightUnit === "kg");
      assertCurrent(h);
      return drawn;
    })().catch(() => failed).then((next) => { if (!left) show(next); });
    return () => { left = true; };
  }, [read, failed]);
  return view ?? <p role="status" className="m-0 px-1 text-caption text-muted">Reading your report…</p>;
}
