"use client";

import { useSyncExternalStore } from "react";
import { MASCOTS, mascotOf, type MascotKey } from "@/components/today/island/mascots";
import { loadStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { PET_ART, petState, type PetDay, type PetMood, type PetState, type PetWhen } from "@/lib/today/pet-mood";

/** Companion mood and cheer line for the well/overview stage. */
export function wellPet(day: PetDay, hour: number | null, when: PetWhen, cheer: boolean, mascot: MascotKey): PetState {
  const name = MASCOTS[mascot].name;
  const base: PetState = hour === null ? { mood: "content", vitality: null, line: `${name} is here with you.` }
    : petState(day, hour, when, mascot);
  return cheer ? { ...base, mood: "joyful", line: `${name} cheers: today's log grew.` } : base;
}

export const wellArt = (mascot: MascotKey, mood: PetMood): string =>
  mascot === "sprout" ? PET_ART[mood] : MASCOTS[mascot].art[mood];

export const MASCOT_EVENT = "companion-changed";

let cached: MascotKey | null = null;
const snapshot = (): MascotKey => (cached ??= mascotOf(loadStore().settings.mascot).key);
function subscribe(onChange: () => void): () => void {
  cached = null;
  const fresh = () => { cached = null; onChange(); };
  window.addEventListener(SYNCED_EVENT, fresh);
  window.addEventListener(MASCOT_EVENT, fresh);
  return () => { window.removeEventListener(SYNCED_EVENT, fresh); window.removeEventListener(MASCOT_EVENT, fresh); };
}

export function useMascot(): MascotKey {
  return useSyncExternalStore(subscribe, snapshot, () => "sprout");
}
