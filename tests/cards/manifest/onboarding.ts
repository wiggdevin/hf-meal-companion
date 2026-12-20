import { card as c, type CardManifestEntry } from "../manifest";
const D = "components/Onboarding/";
export const ONBOARDING_CARDS: CardManifestEntry[] = [
  c(D + "OnboardingSteps.tsx", "OnboardingSteps", "tests/cards/onboarding.test.tsx", "body", "activity", "goal", "preferences",
    "classifying", "plan incomplete", "plan complete"),
  c(D + "OnboardingInvite.tsx", "OnboardingInvite", "tests/onboarding/invite.test.ts", "hidden", "offered", "dismissed"),
  c(D + "TileGrid.tsx", "TileGrid", "components/Onboarding/FallingFoodPile.test.tsx", "unselected", "selected"),
  c(D + "reward/RewardPlateCard.tsx", "RewardPlateCard", "components/Onboarding/reward/RewardPlateCard.test.tsx", "preparing", "ready",
    "numbers shown"),
];
