import "server-only";
import { householdEnabled, membershipEnabled } from "@/lib/billing/config";
import { enabledMethods, type CaptureMethod } from "@/lib/capture/flags";
export type AppCapabilities = {
  coach: boolean;
  scan: boolean;
  captureMethods: CaptureMethod[];
  device?: { enabled: boolean; ouraConfigured: boolean };
  /** Only there while switched on: without them Settings asks the server nothing about membership. */
  membership?: true;
  household?: true;
};
type CapabilityEnv = Record<string, string | undefined>;
function enabled(value: string | undefined): boolean {
  return value === "1" || value === "true";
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
      env.OURA_CLIENT_ID && env.OURA_CLIENT_SECRET && env.OURA_REDIRECT_URI) },
    ...(membershipEnabled(env) && { membership: true as const }),
    ...(householdEnabled(env) && { household: true as const }),
  };
}
