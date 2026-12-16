/**
 * Card manifest shard `shopping` (owner: W7; docs/plans/2026-10-19-ui-makeover.md §8).
 * Shopping lists, their line cards and the Today shopping card.
 *
 * Data, not a test: `tests/cards/manifest.ts` concatenates every shard into `CARD_MANIFEST`, and
 * `tests/cards/inventory.test.ts` reads it. No wildcard and no orphan allowlist, here as there.
 */
import type { CardManifestEntry } from "../manifest";

export const SHOPPING_CARDS: CardManifestEntry[] = [
  { path: "components/today/ShoppingTodayCard.tsx", card: "ShoppingTodayCard",
    states: ["to buy", "off", "no list"],
    renderTest: "tests/today/shopping-today-card.test.tsx" },
  { path: "components/ShoppingLineCard.tsx", card: "ShoppingLineCard",
    states: ["rounded shopping amounts", "readable meal source references"],
    renderTest: "tests/shopping/ui.test.tsx" },
  { path: "components/ShoppingPurchaseWindowCard.tsx", card: "ShoppingPurchaseWindowCard",
    states: ["persisted weekly Buy", "saves a check"],
    renderTest: "tests/shopping/ui.test.tsx" },
  { path: "components/shopping/SavedListsSheet.tsx", card: "SavedListsSheet",
    states: ["starts a new named list", "renames a list", "confirms before deleting"],
    renderTest: "tests/shopping/saved-list-switcher.test.tsx" },
  // Phase 20 1b S5/B4: the Pantry panel, rendered through ShoppingView.
  { path: "components/shopping/PantryPanel.tsx", card: "PantryPanel",
    states: ["says what confirmed stock saved", "re-confirms one as it is", "says so when the re-confirm fails"],
    renderTest: "tests/shopping/value-ui.test.tsx" },
  // Phase 20 2a S7: the per-store Section order sheet, rendered through ShopMode.
  { path: "components/shopping/SectionOrderSheet.tsx", card: "SectionOrderSheet",
    states: ["moves sections with up and down buttons", "resets to the default order",
      "says when another device changed the store"],
    renderTest: "tests/shopping/walk-order.test.tsx" },
  // JADOS 04a JD-007: on-demand store comparison sheet, rendered through ShoppingList.
  { path: "components/shopping/StoreCompareSheet.tsx", card: "StoreCompareSheet",
    states: ["not open by default", "calls a store cheapest", "Current store", "no saved stores",
      "one store", "no prices", "stale prices", "mixed currency", "off", "failed read",
      "assigning a chosen store fails"],
    renderTest: "tests/shopping/store-compare-ui.test.tsx" },
  // JADOS 04a JD-011: on-demand share preview sheet, rendered through ShoppingList.
  { path: "components/shopping/SharePreviewSheet.tsx", card: "SharePreviewSheet",
    states: ["opens a preview first", "leaves out rule marks", "toggles rule marks",
      "falls back to clipboard", "clipboard failure"],
    renderTest: "tests/shopping/share-preview-ui.test.tsx" },
  // JADOS 04a A4: nearby lunch & saved home/travel areas panel, rendered through ShoppingView.
  { path: "components/shopping/NearbyLunchPanel.tsx", card: "NearbyLunchPanel",
    states: ["denied location manual fallback", "independent home/travel area save & erase",
      "honest fallback"],
    renderTest: "tests/shopping/jados-nearby-lunch.test.ts" },
  // JADOS 04b: on-demand retailer handoff sheet, rendered through ShoppingList.
  { path: "components/shopping/RetailerHandoffSheet.tsx", card: "RetailerHandoffSheet",
    states: ["explicit non-order warning", "matched/uncovered breakdown", "unsupported channel"],
    renderTest: "tests/shopping/jados-modes-areas-handoff.test.ts" },
  // Blueprint Track 2: Budget overview card, Budget sheet, Store card, and lazy Shop sheets.
  { path: "components/shopping/BudgetOverviewCard.tsx", card: "BudgetOverviewCard",
    states: ["under budget", "near budget", "over budget", "no target presets", "no prices empty state"],
    renderTest: "tests/shop/card-budget.test.tsx" },
  { path: "components/shopping/BudgetSheet.tsx", card: "BudgetSheet",
    states: ["target presets", "custom target", "mode deltas", "top cost drivers"],
    renderTest: "tests/shop/card-budget.test.tsx" },
  { path: "components/shopping/StoreCard.tsx", card: "StoreCard",
    states: ["estimated total", "favorite toggle", "Set as my store", "Directions"],
    renderTest: "tests/shop/card-budget.test.tsx" },
  { path: "components/shopping/PickSheet.tsx", card: "PickSheet",
    states: ["PickSheet"],
    renderTest: "tests/shop/card-budget.test.tsx" },
  { path: "components/shopping/IdeasSheet.tsx", card: "IdeasSheet",
    states: ["IdeasSheet"],
    renderTest: "tests/shop/card-budget.test.tsx" },
  { path: "components/shopping/PlanSheet.tsx", card: "PlanSheet",
    states: ["PlanSheet"],
    renderTest: "tests/shop/card-budget.test.tsx" },
  { path: "components/shopping/PantryPhotoSheet.tsx", card: "PantryPhotoSheet",
    states: ["PantryPhotoSheet"],
    renderTest: "tests/shop/card-budget.test.tsx" },
  { path: "components/shopping/NearbyLunchSheet.tsx", card: "NearbyLunchSheet",
    states: ["NearbyLunchSheet"],
    renderTest: "tests/shop/card-budget.test.tsx" },
];
