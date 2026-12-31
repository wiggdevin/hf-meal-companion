import "server-only";
import { householdEnabled, membershipEnabled } from "@/lib/billing/config";
import { enabledMethods, type CaptureMethod } from "@/lib/capture/flags";
export type AppCapabilities = {
  coach: boolean;
  scan: boolean;
  captureMethods: CaptureMethod[];
  /** `site` is the address of the app that stays: null on a preview or a developer's server, absent where the server cannot say. */
  device?: { enabled: boolean; ouraConfigured: boolean; site?: string | null };
  /** Only there while switched on: without them Settings asks the server nothing about membership. */
  membership?: true;
  household?: true;
  /** Only there while somebody is named to read support messages. Settings then asks the server whether it is this account. */
  support?: true;
};
type CapabilityEnv = Record<string, string | undefined>;
function enabled(value: string | undefined): boolean {
  return value === "1" || value === "true";
}
function siteToKeep(env: CapabilityEnv): { site?: string | null } {
  // A phone signs in to a developer's server over https only (the session cookie is Secure), so its address looks real.
  if (env.NODE_ENV === "development") return { site: null };
  if (!env.VERCEL_ENV) return {};
  if (env.VERCEL_ENV !== "production") return { site: null };
  const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim() ?? "";
  return /^[a-z0-9.-]+$/i.test(host) ? { site: `https://${host}` } : {};
}
export function coachEnabled(env: CapabilityEnv = process.env): boolean {
  return enabled(env.COACH_ENABLED);
}
export function readAppCapabilities(env: CapabilityEnv): AppCapabilities {
  const healthEnabled = enabled(env.HEALTH_INGEST_ENABLED);
  return {
    coach: coachEnabled(env),
    scan: enabled(env.FEATURE_SCAN ?? env.NEXT_PUBLIC_FEATURE_SCAN),
    captureMethods: enabledMethods(env.CAPTURE_METHODS ?? ""),
    // Connect Oura follows the start route's own flag test (any non-empty value), not the device setup's.
    device: { enabled: healthEnabled, ouraConfigured: Boolean(env.HEALTH_INGEST_ENABLED &&
      env.OURA_CLIENT_ID && env.OURA_CLIENT_SECRET && env.OURA_REDIRECT_URI), ...siteToKeep(env) },
    ...(membershipEnabled(env) && { membership: true as const }),
    ...(householdEnabled(env) && { household: true as const }),
    ...(env.SUPPORT_REVIEWER_USER_IDS?.trim() && { support: true as const }),
  };
}
