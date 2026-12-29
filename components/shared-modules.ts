"use client";
// Modules that most signed-in screens use. The bundler copies a module into each screen's chunks unless the
// layout already has it, so these load once, with the layout (scripts/perf-budget.json holds the total).
// A sheet that several screens open gets one loader here (HealthSources): a dynamic() in each screen ships it once per screen.
import "@/components/ui/CardFrame";
import "@/components/ui/PageTitle";
import "@/components/ui/Field";
import "@/components/ui/Surface";
import "@/components/ui/EmptyState";
import "@/components/ui/ListRow";
import "@/components/ui/ConfirmSheet";
import "@/components/ui/Button";
import "@/components/Segmented";
import "@/components/HeaderAvatar";
import "@/components/today/island/SproutFigure";
import "@/lib/shopping-client";
import "@/lib/estimator-client";
import "@/lib/body-profile-client";
import "@/lib/foods/starter-client";
import "@/lib/foods/aisle";
import "@/lib/rule-review-client";
import "@/lib/constraints-client";
import "@/lib/training/active-program";
import "@/lib/training/tab-lock";
import "@/lib/sync/idb";
import "@/lib/errors/user-message";
import "@/components/AddFoodSheet";
import "@/components/HealthSources";
import "@/components/recipes-hub/SuggestionCard";
import "@/components/recipes-hub/SuggestionCarousel";
import "@/components/body/NativeAppleHealthCard";
import "@/components/MyFoods.list";
import "@/components/ProposalCard";
import "@/lib/health/workouts";
import { OnboardingSignOutButton } from "@/components/Onboarding/OnboardingSignOut";
import { isSavableText } from "@/components/custom-rule-text";
import AgentStage from "@/components/dash/AgentStage";
import { SocialApiError } from "@/components/social/social-client";
import { readStashedTribePreference } from "@/components/social/tribe-preference";
import { remindersRequest } from "@/lib/reminders/request";
import { petState } from "@/lib/today/pet-mood";

// The bundler drops an import when nothing uses it and the module does nothing by itself, so these are named here.
Object.freeze([OnboardingSignOutButton, isSavableText, readStashedTribePreference, remindersRequest,
  AgentStage, SocialApiError, petState]);
