"use client";

import { useEffect, useState } from "react";
import Notice from "@/components/ui/Notice";
import { accountFetch, accountJson, currentAccountOrNull, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import type { ProfileInstance } from "@/lib/policy/profiles/types";
import { loadStore } from "@/lib/store";

/** No source the app trusts certifies a food, so most foods stay unconfirmed. */
const UNCONFIRMED = "We can’t confirm halal or kosher for most foods yet, so they read “not verified”.";
const needsNote = (id: string) => id === "halal" || id === "kosher";

/** Profiles added under "More dietary profiles" with a rule that is switched on. A diet flag's own profile is not one. */
export const addedProfileIds = (instances: readonly ProfileInstance[], legacyProfileIds: readonly string[]) =>
  instances.filter((i) => !legacyProfileIds.includes(i.profileId) && i.rules.some((r) => r.confirmation === "confirmed"))
    .map((i) => i.profileId);

/** Those profiles are stored only on the server. Read directly: fetchProfileInstances also moves the rules epoch. */
function useAddedHalalOrKosher(ask: boolean): boolean {
  const [handle, setHandle] = useState<AccountHandle | null>(() => currentAccountOrNull());
  const [found, setFound] = useState<AccountHandle | null>(null);
  useEffect(() => {
    const ready = onAccountReady(setHandle);
    const gone = onAccountGone(() => setHandle(null));
    return () => { ready(); gone(); };
  }, []);
  useEffect(() => {
    if (!ask || !handle) return;
    let live = true;
    void accountFetch(handle, "/api/profile/instances").then(async (res) => {
      if (!res.ok) return;
      const body = await accountJson<{ instances: ProfileInstance[]; legacyProfileIds?: string[] }>(handle, res);
      if (live && addedProfileIds(body.instances, body.legacyProfileIds ?? []).some(needsNote)) setFound(handle);
    }).catch(() => { /* Offline or signed out: the held foods still say "not verified". */ });
    return () => { live = false; };
  }, [ask, handle]);
  return found !== null && found === handle;
}

/**
 * `flags`: the choices on screen. Without them, the ones this phone has saved.
 * `ask`: also look for a saved halal or kosher profile. Off where the caller already has the profiles.
 */
export default function HalalKosherNote({ flags = loadStore().settings.dietPrefs?.flags, ask = true, className }: {
  flags?: readonly string[]; ask?: boolean; className?: string;
}) {
  const flagged = Array.isArray(flags) && flags.some(needsNote);
  const added = useAddedHalalOrKosher(ask && !flagged);
  if (!flagged && !added) return null;
  return <Notice tone="info" title="Halal and kosher" className={className}>{UNCONFIRMED} You can still log anything you eat.</Notice>;
}
