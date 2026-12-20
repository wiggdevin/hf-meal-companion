"use client";

import { useEffect, useState } from "react";
import { currentAccountOrNull, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";

const accountKeyOf = (h: AccountHandle | null): string | null => (h ? `${h.userId}:${h.epoch}` : null);
export const currentAccountKey = (): string | null => accountKeyOf(currentAccountOrNull());

export function useAccountKey(): string | null {
  const [key, setKey] = useState<string | null>(currentAccountKey);
  useEffect(() => {
    const offReady = onAccountReady((h) => setKey(accountKeyOf(h)));
    const offGone = onAccountGone(() => setKey(null));
    return () => { offReady(); offGone(); };
  }, []);
  return key;
}
