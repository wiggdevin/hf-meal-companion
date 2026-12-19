import { Suspense } from "react";
import { notFound } from "next/navigation";
import OnboardingGallery from "@/components/Onboarding/OnboardingGallery";
export default function OnboardingDesignPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Suspense><OnboardingGallery /></Suspense>;
}
