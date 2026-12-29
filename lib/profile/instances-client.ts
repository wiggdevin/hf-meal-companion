"use client";
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import type { ProfileSummary } from "@/lib/policy/profiles/catalog-summary";
import type { ProfileInstance } from "@/lib/policy/profiles/types";
import { noteFoodRulesChanged, noteRulesSignature } from "@/lib/foods/rules-epoch";
import { formatUserError } from "@/lib/errors/user-message";

const ROUTE = "/api/profile/instances";
export type FacetConfirmation = { facet: string; confirmed: boolean; expiresAt?: string };

async function readOk<T>(h: AccountHandle, res: Response): Promise<T> {
  if (res.status === 409) noteFoodRulesChanged(undefined, h.userId);
  if (!res.ok) {
    const body = await accountJson<{ error?: string; message?: string }>(h, res).catch(() => ({
      error: undefined, message: undefined,
    }));
    throw new Error(formatUserError({
      status: res.status, code: body.error, message: body.message,
      retryAfterHeader: res.headers.get("retry-after"), fallback: "Could not update your food profile. Try again.",
    }));
  }
  return accountJson<T>(h, res);
}
const instancesSignature = (instances: readonly ProfileInstance[]) =>
  JSON.stringify(instances.map((i) => JSON.stringify(i)).sort());
export async function fetchProfileInstances(
  h: AccountHandle,
): Promise<{ instances: ProfileInstance[]; catalog: ProfileSummary[]; legacyProfileIds: string[] }> {
  const res = await accountFetch(h, ROUTE, { method: "GET" });
  const body = await readOk<{ instances: ProfileInstance[]; catalog: ProfileSummary[]; legacyProfileIds: string[] }>(h, res);
  if (Array.isArray(body?.instances)) {
    noteRulesSignature("profile-instances", instancesSignature(body.instances), h.userId);
  }
  return body;
}

async function putInstance(h: AccountHandle, payload: unknown): Promise<ProfileInstance> {
  const res = await accountFetch(h, ROUTE, {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
  });
  const { instance } = await readOk<{ instance: ProfileInstance }>(h, res);
  noteFoodRulesChanged(undefined, h.userId);
  return instance;
}

export function confirmProfileInstance(
  h: AccountHandle, profileId: string, confirmations: readonly FacetConfirmation[],
  options?: Readonly<Record<string, boolean>>,
): Promise<ProfileInstance> {
  return putInstance(h, { profileId, confirmations, ...(options ? { options } : {}) });
}

export function confirmFoodPreference(
  h: AccountHandle, foodName: string, strength: "prefer" | "avoid",
): Promise<ProfileInstance> {
  return putInstance(h, { foodPreference: { foodName, strength, confirmed: true } });
}

export async function removeProfileInstance(h: AccountHandle, profileId: string): Promise<void> {
  const res = await accountFetch(h, `${ROUTE}?profileId=${encodeURIComponent(profileId)}`, { method: "DELETE" });
  await readOk(h, res);
  noteFoodRulesChanged(undefined, h.userId);
}
