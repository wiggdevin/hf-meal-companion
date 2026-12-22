import { card as c, type CardManifestEntry } from "../manifest";
const R0 = "tests/body/liquid-body.test.tsx", R1 = "tests/cards/body.test.tsx", D = "components/body/";
export const BODY_CARDS: CardManifestEntry[] = [
  c("components/BodyTodayCard.tsx", "BodyTodayCard", "tests/body/today-card.test.tsx", "loading", "offline", "empty", "profile error",
    "loaded"),
  c("app/body/page.tsx", "BodyEmptyState", R1, "skeleton", "empty", "loaded"),
  c("components/BodyDashboard.tsx", "BodyDashboard", R1, "loaded", "offline", "profile error", "movement insufficient",
    "movement populated", "sources empty", "sources active", "sources revoked"),
  c("components/HealthMetricCard.tsx", "HealthMetricCard", R1, "populated", "no data"),
  c(D + "LiquidDynamicCard.tsx", "LiquidDynamicCard", R0, "loading", "error", "needs profile", "held", "off preview", "active",
    "offline"),
  c(D + "ExerciseSection.tsx", "ExerciseSection", R0, "loading", "empty", "populated", "offline"),
  c(D + "SleepRecoveryCard.tsx", "SleepRecoveryCard", R0, "loading", "empty", "populated", "offline"),
  c(D + "NativeAppleHealthCard.tsx", "NativeAppleHealthCard", R0, "hidden on web", "ready", "connected", "syncing"),
  c("components/training/ProgramSheet.tsx", "ProgramSheet", "tests/training-ui/live-player.test.tsx", "overview", "committing",
    "partial", "committed"),
  c("components/training/studio/RestPanel.tsx", "RestPanel", "tests/training-ui/studio.test.tsx", "counting down", "over", "effort saved"),
];
