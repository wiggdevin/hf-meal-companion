import OnboardingRouteShell from "@/components/Onboarding/OnboardingRouteShell";

export const dynamic = "force-dynamic";

export default function OnboardingPage() {
  const rollout = process.env.NEXT_PUBLIC_CHAT_ONBOARDING;
  return <OnboardingRouteShell forceManual={rollout !== undefined && rollout !== "1"} offerGuide={rollout === undefined} />;
}
