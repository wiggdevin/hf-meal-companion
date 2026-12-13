"use client";

import { useEffect, useState } from "react";

type Screens = typeof import("./screens");
let loaded: Screens | null = null;

const load = async (): Promise<Screens> => (loaded = await import("./screens"));

/**
 * The session screens, loaded on their own so the first paint of Train does not wait for them. They
 * are fetched in the background once the page is up, because a lift often starts where there is no
 * signal; the service worker then keeps them. `failed` means the phone is offline before that happened.
 */
export function useScreens(): { screens: Screens | null; failed: boolean; retry: () => void } {
  const [screens, setScreens] = useState(loaded);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (screens !== null) return;
    let wanted = true;
    load().then((next) => { if (wanted) { setScreens(next); setFailed(false); } },
      () => { if (wanted) setFailed(true); });
    const online = () => setAttempt((n) => n + 1);
    window.addEventListener("online", online);
    return () => { wanted = false; window.removeEventListener("online", online); };
  }, [screens, attempt]);
  return { screens, failed, retry: () => setAttempt((n) => n + 1) };
}
