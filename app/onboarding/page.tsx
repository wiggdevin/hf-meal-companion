import OnboardingRouteShell from "@/components/Onboarding/OnboardingRouteShell";

export const dynamic = "force-dynamic";

export default function OnboardingPage() {
  return <OnboardingRouteShell forceManual={process.env.NEXT_PUBLIC_CHAT_ONBOARDING === "0"} />;
}
