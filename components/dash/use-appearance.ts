"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import { currentAccountOrNull, isAccountClosing, isCurrent, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { companions, looks, type Companion, type Look } from "./companions";

const KEY = "dash-appearance", CHANGED = "dash:appearance", EVENTS = [CHANGED, "storage"] as const;
function subscribe(refresh: () => void) {
  const ready = onAccountReady(refresh), gone = onAccountGone(refresh);
  EVENTS.forEach((e) => window.addEventListener(e, refresh));
  return () => { ready(); gone(); EVENTS.forEach((e) => window.removeEventListener(e, refresh)); };
}
const snapshot = () => {
  const owner = currentAccountOrNull();
  return owner && !isAccountClosing() ? readAccountItem(owner, KEY) : null;
};

type Appearance = { skin: Companion; look: Look };
export const AppearanceContext = createContext<Appearance>({ skin: "dash", look: "c" });
export const useAppearance = () => useContext(AppearanceContext);

export function useStoredAppearance(): Appearance {
  const [skin, look] = useSyncExternalStore(subscribe, snapshot, () => null)?.split("/") ?? [];
  return {
    skin: skin && Object.hasOwn(companions, skin) ? (skin as Companion) : "dash",
    look: look && Object.hasOwn(looks, look) ? (look as Look) : "c",
  };
}

export function saveAppearance(owner: AccountHandle, skin: Companion, look: Look) {
  if (!isCurrent(owner) || isAccountClosing() || !writeAccountItem(owner, KEY, `${skin}/${look}`)) return false;
  window.dispatchEvent(new Event(CHANGED));
  return true;
}
