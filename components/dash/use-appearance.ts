"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import { currentAccountOrNull, isAccountClosing, isCurrent, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { companions, looks, type Companion, type Look } from "./companions";

const key = "dash-appearance";
const changed = "dash:appearance";

function subscribe(refresh: () => void) {
  const ready = onAccountReady(refresh);
  const gone = onAccountGone(refresh);
  window.addEventListener(changed, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    ready();
    gone();
    window.removeEventListener(changed, refresh);
    window.removeEventListener("storage", refresh);
  };
}

function snapshot() {
  const owner = currentAccountOrNull();
  return owner && !isAccountClosing() ? readAccountItem(owner, key) : null;
}

type Appearance = { skin: Companion; look: Look };
export const AppearanceContext = createContext<Appearance>({ skin: "dash", look: "c" });

export function useAppearance() {
  return useContext(AppearanceContext);
}

export function useStoredAppearance(): Appearance {
  const value = useSyncExternalStore(subscribe, snapshot, () => null);
  const [skin, look] = value?.split("/") ?? [];
  return {
    skin: skin && Object.hasOwn(companions, skin) ? skin as Companion : "dash",
    look: look && Object.hasOwn(looks, look) ? look as Look : "c",
  };
}

export function saveAppearance(owner: AccountHandle, skin: Companion, look: Look) {
  if (!isCurrent(owner) || isAccountClosing() || !writeAccountItem(owner, key, `${skin}/${look}`)) return false;
  window.dispatchEvent(new Event(changed));
  return true;
}
