/** The phone's read of the health answers that hold a pace or hide a figure. Null when either half could not be read: treat that as held. */
import { accountHandle } from "@/lib/device/account";
import { loadConstraints } from "@/lib/constraints-client";
import { fetchProfileInstances } from "@/lib/profile/instances-client";
import { targetEligibility, type TargetEligibility } from "@/lib/profile/rate-eligibility";

export type StoredEligibilityReads = { constraints: typeof loadConstraints; instances: typeof fetchProfileInstances };
export const defaultReads: StoredEligibilityReads = { constraints: loadConstraints, instances: fetchProfileInstances };

export async function readStoredEligibility(reads: StoredEligibilityReads = defaultReads): Promise<TargetEligibility | null> {
  const h = accountHandle();
  try {
    const [constraints, instances] = await Promise.all([reads.constraints({ account: h }), reads.instances(h)]);
    return !constraints ? null : targetEligibility({ conditions: constraints.profile.conditions, profiles: instances.instances.map((i) => ({ profileId: i.profileId, source: i.source })) });
  } catch { return null; }
}
