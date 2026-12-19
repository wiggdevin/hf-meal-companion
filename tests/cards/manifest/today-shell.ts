import { card as c, type CardManifestEntry } from "../manifest";
export const TODAY_SHELL_CARDS: CardManifestEntry[] = [
  c("components/today/DayCard.tsx", "DayCard", "components/today/DayCard.test.tsx", "calendar", "overview", "without targets",
    "reduced motion"),
  c("components/DayNutrients.tsx", "DayNutrients", "tests/cards/day-nutrients.test.tsx", "hidden", "under", "in band", "over", "unknown"),
  c("app/page.tsx", "Today", "tests/cards/today.test.tsx", "saving elsewhere banner", "floor-day banner", "empty slots"),
  c("components/TodayDayStrip.tsx", "TodayDayStrip", "components/TodayDayStrip.test.tsx", "complete", "partial", "empty", "expanded"),
];
