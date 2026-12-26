"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccountChanged, accountHandle, AccountNotBound, onAccountGone } from "@/lib/device/account";
import { remindersRequest } from "@/lib/reminders/request";
import type { RemindersAnswer } from "@/lib/reminders/types";

/** The reminders of the account. They are read again when the person comes back to the app, because one can have come in the meantime. */
export function useReminders() {
  const [answer, setAnswer] = useState<RemindersAnswer | null>(null), [failed, setFailed] = useState(false), asked = useRef(0);
  const load = useCallback(async () => {
    const run = ++asked.current;
    try {
      const next = await remindersRequest<RemindersAnswer>(accountHandle(), "");
      if (run === asked.current) { setAnswer(next); setFailed(false); }
    } catch (error) {
      if (run === asked.current && !(error instanceof AccountChanged) && !(error instanceof AccountNotBound)) setFailed(true);
    }
  }, []);
  /** What a change answered. An older read that is still on its way no longer counts. */
  const take = useCallback((next: RemindersAnswer) => { asked.current += 1; setAnswer(next); setFailed(false); }, []);
  useEffect(() => {
    const back = () => { if (document.visibilityState === "visible") void load(); };
    const off = onAccountGone(() => { asked.current += 1; setAnswer(null); setFailed(false); });
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(); document.addEventListener("visibilitychange", back);
    return () => { asked.current += 1; off(); document.removeEventListener("visibilitychange", back); };
  }, [load]);
  return { answer, failed, load, take };
}
