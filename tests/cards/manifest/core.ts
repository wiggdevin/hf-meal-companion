import { card as c, type CardManifestEntry } from "../manifest";
export const CORE_CARDS: CardManifestEntry[] = [
  c("components/today/RebalancePanel.tsx", "RebalancePanel", "tests/rebalance/panel.test.tsx", "hidden", "missed", "remaining", "empty"),
  c("components/LoggedExtras.tsx", "LoggedExtraCard", "components/LoggedExtras.test.tsx", "pending", "stale", "unsaved", "lost",
    "kcal pending", "off-plan", "unknown slot"),
  c("components/MacroRings.tsx", "MacroRings", "components/MacroRings.test.tsx", "drawing", "done", "needs profile"),
  c("components/WaterDial.tsx", "WaterDial", "tests/cards/water-dial.test.tsx", "idle", "added", "held", "add did not land"),
  c("components/ActivityMismatchPrompt.tsx", "ActivityMismatchPrompt", "tests/activity/prompt.test.ts", "ready", "saving", "saved",
    "failed", "flag off"),
  c("components/TdeeLines.tsx", "TdeeLines", "tests/body/tdee-lines.test.tsx", "burn-in", "held", "blocked", "estimating",
    "missing device energy", "starting", "provisional", "adaptive", "held reason", "needs a check", "no profile", "no phase"),
  c("components/WeightTrend.tsx", "WeightTrend", "tests/cards/body.test.tsx", "hidden under 20 weigh-ins", "hidden in burn-in",
    "mounted", "no series", "provisional phase", "starting phase"),
  c("components/RuleReviewCard.tsx", "RuleReviewCard", "components/RuleReviewCard.test.tsx", "requires an explicit choice",
    "refreshes the rule list"),
  c("components/RecipeResultCard.tsx", "RecipeResultCard", "tests/cards/recipe-results.test.tsx", "full details", "rule issue"),
  c("components/InstallPrompt.tsx", "InstallPrompt", "components/InstallPrompt.test.tsx", "hidden", "standalone", "android",
    "unavailable", "declined", "safari", "browsers", "open safari", "dismissed"),
];
