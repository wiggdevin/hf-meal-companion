"use client";

import { useEffect, useState } from "react";
import Notice from "@/components/ui/Notice";
import { accountFetch, accountJson, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import type { ProfileInstance } from "@/lib/policy/profiles/types";
import { loadStore } from "@/lib/store";

/** No source the app trusts certifies a food, so most foods stay unconfirmed. */
const UNCONFIRMED = "We can’t confirm halal or kosher for most foods yet, so they read “not verified”.";
const needsNote = (id: string) => id === "halal" || id === "kosher";
/** Rules no food name can clear. A profile with none of them switched on can still pass plain foods, so it gets no note. */
const HOLDS = new Set(["blood_product", "fish_without_fins_scales", "mixes_meat_and_dairy"]);

/** Halal and kosher profiles that hold plain foods, leaving out `skip` (the diet flags' own, when the flags are on screen). */
export const holdingProfileIds = (instances: readonly ProfileInstance[], skip: readonly string[] = []) =>
  instances.filter((i) => needsNote(i.profileId) && !skip.includes(i.profileId)
    && i.rules.some((r) => r.confirmation === "confirmed" && HOLDS.has(r.facet))).map((i) => i.profileId);

/** Those profiles are stored only on the server. Read directly: fetchProfileInstances also moves the rules epoch. */
function useStoredHalalOrKosher(ask: boolean, choicesOnScreen: boolean): boolean {
  const [handle, setHandle] = useState<AccountHandle | null>(null);
  const [found, setFound] = useState<AccountHandle | null>(null);
  useEffect(() => {
    const ready = onAccountReady(setHandle); // fires at once when the account is already ready
    const gone = onAccountGone(() => setHandle(null));
    return () => { ready(); gone(); };
  }, []);
  useEffect(() => {
    if (!ask || !handle) return;
    const stop = new AbortController();
    void accountFetch(handle, "/api/profile/instances", { cache: "no-store", signal: stop.signal }).then(async (res) => {
      if (!res.ok) return;
      const body = await accountJson<{ instances: ProfileInstance[]; legacyProfileIds?: string[] }>(handle, res);
      const held = holdingProfileIds(body.instances, choicesOnScreen ? body.legacyProfileIds : []).length > 0;
      if (!stop.signal.aborted) setFound(held ? handle : null);
    }).catch(() => { /* Offline or signed out: the held foods still say "not verified". */ });
    return () => stop.abort();
  }, [ask, handle, choicesOnScreen]);
  return found !== null && found === handle;
}

/**
 * `flags`: the choices on screen. Without them, the ones this phone has saved.
 * `ask`: also look for a saved halal or kosher profile. Off where the caller already has the profiles.
 */
export default function HalalKosherNote({ flags, ask = true, className }: {
  flags?: readonly string[]; ask?: boolean; className?: string;
}) {
  const shown = flags ?? loadStore().settings.dietPrefs?.flags;
  const flagged = Array.isArray(shown) && shown.some(needsNote);
  const stored = useStoredHalalOrKosher(ask && !flagged, flags !== undefined);
  if (!flagged && !stored) return null;
  return <Notice tone="info" title="Halal and kosher" className={className}>{UNCONFIRMED} You can still log anything you eat.</Notice>;
}
