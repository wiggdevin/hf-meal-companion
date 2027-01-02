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
import ProgramBuilderLoader from "@/components/training/ProgramBuilderLoader";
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
import { canCorrect } from "@/lib/log/correct-portion";
import { parseAmount } from "@/lib/capture/quantity";
import { PAPERS } from "@/lib/chefs/types";
import { FIELDS } from "@/lib/chefs/form";
import { useMascot } from "@/components/today/island/well-pet";
import { useHiddenCompanions } from "@/lib/today/companion-visibility";
import PhotoCapture from "@/components/PhotoCapture";
import RuleReviewCard from "@/components/RuleReviewCard";
import FirstRun from "@/components/jados/FirstRun";
import { recentMeals } from "@/lib/log/recent-meals";
import ErrorScreen from "@/components/ErrorScreen";
import { SignInCodeForm } from "@/components/SignInCodeForm";
import FoodWorldSection from "@/components/settings/FoodWorldSection";
import { fetchSleep } from "@/lib/health/workouts-client";
import { useTodayBody } from "@/lib/health/today-card";
import { chartDays } from "@/lib/body-window";
import { useNights } from "@/components/training/useNights";
import { planHere } from "@/lib/training/other-plan";
import { useOnline } from "@/lib/use-online";
import PhotoPrivacyNotice from "@/components/ui/PhotoPrivacyNotice";
import SettingsSection from "@/components/settings/Section";
import Card from "@/components/settings/Card";
import NoticeTurn from "@/components/settings/NoticeTurn";
import { useReminders } from "@/components/settings/use-reminders";
import { persistProfilePatch } from "@/components/settings/profile-write";
import { nextMealKey } from "@/lib/today/board";
import { useAcceptedRecipes } from "@/components/today/useAcceptedRecipes";
import { rateLabel } from "@/components/goal-rate-copy";
import TourLayer from "@/components/tour/TourLayer";
import { signInAuth } from "@/lib/sign-in-client";
import { readBodyCapability } from "@/lib/health/capability";
import { useCalendar } from "@/components/training/useCalendar";
import { loadTaste } from "@/lib/foods/taste-client";
import { loadDiet } from "@/lib/foods/diet-client";
import { MotionConfig } from "motion/react";
import StillBlocked from "@/components/StillBlocked";
import { SavedRuleNotice } from "@/components/DietRuleNotices";
import { applyFlagConstraints } from "@/lib/profile/choice-rules-client";
import { clampMealsPerDay } from "@/lib/settings/meal-count-change";
import { saveExtraNote } from "@/lib/log-note-client";
import { withTicks } from "@/lib/shopping/offline/ticks";
import { shopRows } from "@/lib/shopping/week/rows";

// The bundler drops an import when nothing uses it and the module does nothing by itself, so these are named here.
Object.freeze([OnboardingSignOutButton, isSavableText, readStashedTribePreference, remindersRequest,
  AgentStage, SocialApiError, petState,
  canCorrect, parseAmount, PAPERS, FIELDS, useMascot, useHiddenCompanions, PhotoCapture, RuleReviewCard, FirstRun, recentMeals, ErrorScreen,
  SignInCodeForm, FoodWorldSection, fetchSleep, useTodayBody, chartDays, useNights, planHere, useOnline, PhotoPrivacyNotice, SettingsSection, MotionConfig,
  Card, NoticeTurn, useReminders, persistProfilePatch, nextMealKey, useAcceptedRecipes, rateLabel, TourLayer, signInAuth, readBodyCapability,
  useCalendar, loadTaste, loadDiet, StillBlocked, SavedRuleNotice, applyFlagConstraints, clampMealsPerDay,
  saveExtraNote, withTicks, shopRows]);

// Today, Train, Shop, Routine and Coach share these readers and calculators.
// Importing their definitions performs no reads and starts no account watches.
import { useRoutine } from "@/components/health-week/useRoutine";
import { stepItem } from "@/lib/health-week/supplements";
import { workoutCalendar } from "@/lib/health-week/workout-edits";
import { recoveryWeek } from "@/lib/health/recovery-week";
import { combineNights } from "@/lib/health/combine-nights";
import { setPlan } from "@/lib/training/set-plan";
import { cardioPlan } from "@/lib/training/cardio-plan";
import { quickMeals } from "@/lib/shopping/week/quick-meals";
import { searchWeek } from "@/lib/meals/week-search";
import { readWeek } from "@/lib/shopping/week/load";
import { useTrainingPause } from "@/lib/health-week/training-pause";
Object.freeze([useRoutine,stepItem,workoutCalendar,recoveryWeek,combineNights,setPlan,cardioPlan,quickMeals,searchWeek,readWeek,useTrainingPause]);

// The program builder opens from Coach, Train and Onboarding. The same recovery panel and
// foreground store actions are used from multiple routes. Keep one copy.
import { commitProgram, undoProgramCommit } from "@/lib/training/program-client";
import { syncTrainingPlan } from "@/lib/training/plan-sync";
import { useToday } from "@/components/training/useToday";
import { temporaryOn } from "@/lib/health-week/temporary";
import { refreshOnVisit } from "@/lib/oura/auto-refresh";
import { SHOPPING_CHANGED } from "@/lib/shopping/changed";
import { metresBetween } from "@/lib/shopping/distance";
import { readTrainingPrefs } from "@/lib/training/device-prefs";
import { loadStores, saveStore } from "@/lib/shopping/stores-client";
import { refreshOura } from "@/lib/oura/sync-client";
import Signals from "@/components/health-week/Signals";
import { dayTypeChoices } from "@/lib/plan-day";
import { recentSwapAlternatives } from "@/lib/today/swap-alternatives";
import * as ProgramBuilderLib from "@/lib/training/program-builder";
import * as RecipeResultCardMod from "@/components/RecipeResultCard";
import * as RecallReportMod from "@/components/shopping/RecallReport";
import * as CaptureDraftsMod from "@/lib/capture/drafts";
import * as SocialWorkoutMod from "@/lib/social/workout";
import * as WeekSaveMod from "@/lib/shopping/week/save";
import * as WeekFoodsMod from "@/lib/shopping/week/foods";
import * as MealPreparationMod from "@/components/health-week/MealPreparation";
import * as QuickRotationMod from "@/lib/recipes-hub/quick-rotation";
import * as ApplyDayTypeMod from "@/lib/coach/apply-day-type";
import * as TrainingUiMod from "@/components/training/ui";
import * as WeekFollowMod from "@/lib/shopping/week/follow";
import * as RecipeCarouselMod from "@/components/recipes-hub/RecipeCarousel";
import * as UndoNewestMod from "@/lib/coach/undo-newest";
import * as WorkoutListMod from "@/components/social/WorkoutList";
import * as MealsWeekMod from "@/lib/meals/week";
import * as WeekSearchMod from "@/lib/meals/week-search";
import * as StoredEligibilityMod from "@/lib/profile/stored-eligibility";
import * as TodayCalendarMod from "@/lib/today/calendar";
import * as WeekDraftMod from "@/lib/shopping/week/draft";
import * as UseOpenRowsMod from "@/components/settings/use-open-rows";
import * as SupportClientMod from "@/lib/support/client";
Object.freeze([commitProgram,undoProgramCommit,syncTrainingPlan,useToday,temporaryOn,refreshOnVisit,SHOPPING_CHANGED,metresBetween,readTrainingPrefs,loadStores,saveStore,refreshOura,Signals,dayTypeChoices,recentSwapAlternatives,ProgramBuilderLoader,ProgramBuilderLib,RecipeResultCardMod,RecallReportMod,CaptureDraftsMod,SocialWorkoutMod,WeekSaveMod,WeekFoodsMod,MealPreparationMod,QuickRotationMod,ApplyDayTypeMod,TrainingUiMod,WeekFollowMod,RecipeCarouselMod,UndoNewestMod,WorkoutListMod,MealsWeekMod,WeekSearchMod,StoredEligibilityMod,TodayCalendarMod,WeekDraftMod,UseOpenRowsMod,SupportClientMod]);
