import "server-only";
import { membershipEnabled } from "@/lib/billing/config";
import type { Membership, PaidFeature } from "@/lib/billing/contracts";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { hasPaidFeature, readMembership } from "@/lib/server/billing/entitlements";
import { hasSeatFeature } from "@/lib/server/household/entitlements";

/**
 * The gate in front of anything that is paid for. Only a route for something paid calls it, so a failure here
 * closes that route and no other. Every request reads the stored access again: access that ended is gone at
 * the next request. `userId` must come from the session, because the read uses the service role.
 */

/** Call this first in a membership route: while membership is off the route does not exist and reads nothing. */
export function assertMembershipOn(): void {
  if (!membershipEnabled()) throw new HttpError(404, "not_available", "Membership is not available.");
}

/** A read that failed refuses. The cause keeps a code only, so no log line can quote a row. */
async function readAccess<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (e) {
    const cause = e instanceof HttpError ? e.cause : e;
    const code = (cause as { code?: unknown } | null | undefined)?.code;
    throw new HttpError(503, "access_unavailable", "Your membership could not be checked. Try again.",
      { cause: { code: typeof code === "string" ? code : "unknown" } });
  }
}

/** Returns only when the account has the feature now: its own first, else through a seat in a paid household. */
export async function requirePaidFeature(userId: string, feature: PaidFeature): Promise<void> {
  assertMembershipOn();
  if (!await readAccess(async () => await hasPaidFeature(adminClient(), userId, feature) || hasSeatFeature(adminClient(), userId, feature))) {
    throw new HttpError(403, "membership_required", "This is part of the membership.");
  }
}

/** The account's own membership, safe to send to it. */
export async function ownMembership(userId: string): Promise<Membership> {
  assertMembershipOn();
  return readAccess(() => readMembership(adminClient(), userId));
}
