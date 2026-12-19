import {
  accountFetch, accountHandle, accountJson, rethrowAccountChanged, type AccountHandle,
} from "@/lib/device/account";

export const PROFILE_PILOT_PATH = "/api/onboarding/profile-pilot";
export async function readProfilePilot(
  opts: { fetchImpl?: typeof fetch; account?: AccountHandle } = {},
): Promise<boolean> {
  try {
    const h = opts.account ?? accountHandle();
    const res = await accountFetch(h, PROFILE_PILOT_PATH,
      { cache: "no-store", credentials: "same-origin" }, { budget: "prefs", fetchImpl: opts.fetchImpl });
    if (res.status !== 200) return false;
    const body = await accountJson<unknown>(h, res);
    return typeof body === "object" && body !== null && (body as { enabled?: unknown }).enabled === true;
  } catch (e) {
    rethrowAccountChanged(e);
    return false;
  }
}
