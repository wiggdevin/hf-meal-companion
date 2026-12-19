import FirstRun from "@/components/jados/FirstRun";
import ConversationalOnboarding from "@/components/Onboarding/ConversationalOnboarding";
import OnboardingErrorBoundary from "@/components/Onboarding/OnboardingErrorBoundary";
import OnboardingFlow from "@/components/Onboarding/OnboardingFlow";

export const dynamic = "force-dynamic";

export default function OnboardingPage() {
  const flow = process.env.NEXT_PUBLIC_CHAT_ONBOARDING === "1"
    ? <OnboardingErrorBoundary><ConversationalOnboarding /></OnboardingErrorBoundary>
    : <OnboardingFlow />;
  return <FirstRun>{flow}</FirstRun>;
}
