"use client";

import { useEffect, useRef, useState } from "react";
import { currentAccountOrNull, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import TourLayer, { type TourOpening } from "@/components/tour/TourLayer";
import { TOUR_OPEN_EVENT, markTourSeen, readTourSeen, shouldAutoOpenTour, type TourOpenDetail } from "@/components/tour/tour-seen";

export const AUTO_OPEN_DELAY_MS = 700;
/** Today's overview host: auto-opens once per account after onboarding, or via `requestTour`. */
export default function TodayTour({ onboardedAt }: { onboardedAt: string | null | undefined }) {
  const [account, setAccount] = useState<AccountHandle | null>(() => currentAccountOrNull());
  const [opening, setOpening] = useState<TourOpening | null>(null);
  const seq = useRef(0), auto = useRef(false), pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelPending = () => { if (pending.current !== null) clearTimeout(pending.current); pending.current = null; };
  const openWith = (origin: Element | null) => ({
    origin: origin?.getBoundingClientRect() ?? null, returnFocusTo: origin instanceof HTMLElement ? origin : null, seq: ++seq.current,
  });
  useEffect(() => {
    const ready = onAccountReady((next) => setAccount((prev) =>
      prev && prev.userId === next.userId && prev.epoch === next.epoch ? prev : next));
    const gone = onAccountGone(() => { cancelPending(); setOpening(null); setAccount(null); });
    return () => { ready(); gone(); };
  }, []);
  useEffect(() => {
    if (!account || auto.current || !shouldAutoOpenTour({ onboardedAt, seen: readTourSeen(account) })) return;
    auto.current = true;
    pending.current = setTimeout(() => {
      pending.current = null;
      if (readTourSeen(account) !== "unseen") return;
      setOpening((open) => open ?? openWith(null));
    }, AUTO_OPEN_DELAY_MS);
    return () => { cancelPending(); auto.current = false; };
  }, [account, onboardedAt]);
  useEffect(() => {
    const onOpen = (event: Event) => {
      cancelPending();
      setOpening(openWith((event as CustomEvent<TourOpenDetail>).detail?.origin ?? null));
    };
    window.addEventListener(TOUR_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(TOUR_OPEN_EVENT, onOpen);
  }, []);
  // Seen when it is on the screen, not when it is asked for: its file may not load, and then the next visit opens it.
  return <TourLayer opening={opening} onShown={() => { if (account) markTourSeen(account); }} onClose={() => setOpening(null)} />;
}
