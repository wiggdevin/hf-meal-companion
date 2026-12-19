import {
  accountFetch, accountHandle, accountJson, rethrowAccountChanged, type AccountHandle,
} from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";

export type TribeChoice = "sweet" | "salty";
const TRIBE_STORAGE_KEY = "jadas:pending-tribe";

function withHandle<T>(fn: (h: AccountHandle) => T): T | null {
  try { return fn(accountHandle()); } catch { return null; }
}

export function stashTribePreference(tribe: TribeChoice | null): void {
  withHandle((h) => (tribe === null ? removeAccountItem(h, TRIBE_STORAGE_KEY) : writeAccountItem(h, TRIBE_STORAGE_KEY, tribe)));
}

export function readStashedTribePreference(): TribeChoice | null {
  const raw = withHandle((h) => readAccountItem(h, TRIBE_STORAGE_KEY));
  return raw === "sweet" || raw === "salty" ? raw : null;
}

export function clearStashedTribePreference(): void {
  withHandle((h) => removeAccountItem(h, TRIBE_STORAGE_KEY));
}

type ProfileSummary = {
  adultVerified?: boolean;
  hasProfile?: boolean;
  profile?: { handle: string; displayName: string; bio: string; city: string | null } | null;
};

/** Best-effort tribe sync for existing opted-in adults; never blocks onboarding. */
export async function persistTribeBestEffort(tribe: TribeChoice): Promise<void> {
  stashTribePreference(tribe);
  const h = withHandle((handle) => handle);
  if (!h) return;
  try {
    const getRes = await accountFetch(h, "/api/social/profile", { cache: "no-store" }, { budget: "prefs" });
    if (!getRes.ok) return;
    const current = await accountJson<ProfileSummary>(h, getRes);
    if (!current.adultVerified || !current.hasProfile || !current.profile) return;
    const { handle, displayName, bio, city } = current.profile;
    const putRes = await accountFetch(
      h,
      "/api/social/profile",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handle, displayName, bio, city, tribe }),
      },
      { budget: "prefs" },
    );
    if (putRes.ok) clearStashedTribePreference();
  } catch (error) {
    rethrowAccountChanged(error);
  }
}
