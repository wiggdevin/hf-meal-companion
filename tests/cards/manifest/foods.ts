import { card as c, type CardManifestEntry } from "../manifest";
const R = "tests/cards/foods.test.tsx";
export const FOODS_CARDS: CardManifestEntry[] = [
  c("components/FavoritesStrip.tsx", "FavoritesStrip", R, "read failed", "empty", "pinned", "expanded"),
  c("components/foods/PreferredList.tsx", "PreferredList", "tests/foods/preferred-list.test.tsx", "empty", "grouped by aisle",
    "starred first", "pilot title"),
  c("components/EatenOften.tsx", "EatenOften", "tests/cards/eaten-often.test.tsx", "rule review", "grouped by aisle", "estimated"),
  c("components/MyFoods.tsx", "MyFoods", R, "empty", "eats", "avoid", "save error", "truncated"),
  c("components/AvoidRules.tsx", "AvoidRules", R, "unread", "no rules", "populated", "offline", "load failed"),
  c("components/RecipesSection.tsx", "RecipesSection", R, "empty", "populated", "no calories"),
];
