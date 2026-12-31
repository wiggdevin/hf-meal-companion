import { card as c, type CardManifestEntry } from "../manifest";
export const TODAY_COMPANION_CARDS: CardManifestEntry[] = [
  c("components/today/overview/CompanionCard.tsx", "CompanionCard", "components/today/overview/CompanionCard.test.tsx", "collapsed",
    "collapsed with Seeds", "open", "the pond", "without targets", "hidden"),
  c("components/today/island/LiquidRings.tsx", "LiquidRings", "components/today/LiquidRingsPanel.test.tsx",
    "draws all four rings with Sprout in the middle", "draws the three macro rings without calories"),
  c("components/settings/CompanionSection.tsx", "CompanionSection", "components/today/island/companion-today.test.tsx",
    "a companion chosen", "a save that fails goes back", "a pull moves the picker", "the switch hides the companion",
    "a hidden companion carries a Hidden tag"),
  c("components/today/care/AwardsSheet.tsx", "AwardsSheet", "components/today/care/care-today.test.tsx",
    "earned ones with their day", "open ones with what earns them"),
];
