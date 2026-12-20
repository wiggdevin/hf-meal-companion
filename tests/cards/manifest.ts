/** Card inventory (§8.4): every card-like file, its states, and its render spec. No globs or allowlists. */
import { BODY_CARDS } from "./manifest/body";
import { CARDS_SWEEP_CARDS } from "./manifest/cards-sweep";
import { COACH_CARDS } from "./manifest/coach";
import { CORE_CARDS } from "./manifest/core";
import { FOODS_CARDS } from "./manifest/foods";
import { ONBOARDING_CARDS } from "./manifest/onboarding";
import { SETTINGS_CARDS } from "./manifest/settings";
import { SHEET_CARDS } from "./manifest/sheets";
import { SHOPPING_CARDS } from "./manifest/shopping";
import { SHOPPING_BUILD_CARDS } from "./manifest/shopping-build";
import { SOCIAL_CARDS } from "./manifest/social";
import { TODAY_COMPANION_CARDS } from "./manifest/today-companion";
import { TODAY_OVERVIEW_CARDS } from "./manifest/today-overview";
import { TODAY_SHELL_CARDS } from "./manifest/today-shell";
import { TODAY_TRENDS_CARDS } from "./manifest/today-trends";
import { WEEK_CARDS } from "./manifest/week";

export type CardManifestEntry = { path: string; card: string; states: string[]; renderTest: string };
export function card(path: string, name: string, renderTest: string, ...states: string[]): CardManifestEntry {
  return { path, card: name, states, renderTest };
}
export const CARD_MANIFEST_SHARDS: Record<string, CardManifestEntry[]> = {
  "core": CORE_CARDS, "today-shell": TODAY_SHELL_CARDS, "coach": COACH_CARDS, "onboarding": ONBOARDING_CARDS,
  "sheets": SHEET_CARDS, "today-overview": TODAY_OVERVIEW_CARDS, "today-companion": TODAY_COMPANION_CARDS,
  "today-trends": TODAY_TRENDS_CARDS, "foods": FOODS_CARDS, "shopping": SHOPPING_CARDS,
  "shopping-build": SHOPPING_BUILD_CARDS, "body": BODY_CARDS, "settings": SETTINGS_CARDS,
  "week": WEEK_CARDS, "cards-sweep": CARDS_SWEEP_CARDS, "social": SOCIAL_CARDS,
};
export const CARD_MANIFEST: CardManifestEntry[] = Object.values(CARD_MANIFEST_SHARDS).flat();
