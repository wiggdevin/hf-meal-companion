import {
  accountFetch,
  accountHandle,
  accountJson,
  rethrowAccountChanged,
  type AccountHandle,
} from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";

export type TribeChoice = "sweet" | "salty";

const TRIBE_STORAGE_KEY = "jadas:pending-tribe";

function activeHandle(): AccountHandle | null {
  try {
    return accountHandle();
  } catch {
    return null;
  }
}

/** Stashes the selected JADOS tribe in account-scoped storage without touching the network. */
export function stashTribePreference(tribe: TribeChoice | null): void {
  const h = activeHandle();
  if (!h) return;
  try {
    if (tribe === null) removeAccountItem(h, TRIBE_STORAGE_KEY);
    else writeAccountItem(h, TRIBE_STORAGE_KEY, tribe);
  } catch {
    // Ignore storage quota or account switch errors during optional onboarding preference stash.
  }
}

/** Reads any stashed JADOS tribe choice for the currently bound account. */
export function readStashedTribePreference(): TribeChoice | null {
  const h = activeHandle();
  if (!h) return null;
  try {
    const raw = readAccountItem(h, TRIBE_STORAGE_KEY);
    return raw === "sweet" || raw === "salty" ? raw : null;
  } catch {
    return null;
  }
}

/** Clears the stashed JADOS tribe choice for the currently bound account. */
export function clearStashedTribePreference(): void {
  const h = activeHandle();
  if (!h) return;
  try {
    removeAccountItem(h, TRIBE_STORAGE_KEY);
  } catch {
    // Best effort only.
  }
}

type ExistingProfileSummary = {
  adultVerified?: boolean;
  hasProfile?: boolean;
  profile?: {
    handle: string;
    displayName: string;
    bio: string;
    city: string | null;
  } | null;
};

/**
 * Persists an adult user's tribe choice to `/api/social/profile` best-effort when they already have
 * an opted-in social profile, or keeps it stashed locally for when they opt into `/community`.
 * Never blocks private Meal Companion onboarding.
 */
export async function persistTribeBestEffort(tribe: TribeChoice): Promise<void> {
  stashTribePreference(tribe);
  const h = activeHandle();
  if (!h) return;
  try {
    const getRes = await accountFetch(h, "/api/social/profile", { cache: "no-store" }, { budget: "prefs" });
    if (!getRes.ok) return;
    const current = await accountJson<ExistingProfileSummary>(h, getRes);
    if (!current.adultVerified || !current.hasProfile || !current.profile) return;

    const putRes = await accountFetch(
      h,
      "/api/social/profile",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          handle: current.profile.handle,
          displayName: current.profile.displayName,
          bio: current.profile.bio,
          city: current.profile.city,
          tribe,
        }),
      },
      { budget: "prefs" },
    );
    if (putRes.ok) clearStashedTribePreference();
  } catch (error) {
    rethrowAccountChanged(error);
    // Non-blocking best-effort: keep the local stash for when the user opens /community.
  }
}
