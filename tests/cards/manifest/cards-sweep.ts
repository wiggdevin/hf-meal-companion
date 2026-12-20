import { card as c, type CardManifestEntry } from "../manifest";
export const CARDS_SWEEP_CARDS: CardManifestEntry[] = [
  c("components/SlotCard.tsx", "SlotCard", "tests/cards/today.test.tsx", "empty", "planned", "eaten", "rescheduling", "actions"),
  c("components/plan/IdeaCard.tsx", "IdeaCard", "components/plan/IdeaCard.test.tsx", "idle", "placing"),
  c("components/recipes-hub/SuggestionCard.tsx", "SuggestionCard", "tests/recipes-hub/suggestion-card.test.tsx", "no photo",
    "inside a card", "closes"),
  c("components/today/DuplicateEntryCard.tsx", "DuplicateEntryCard", "components/today/DuplicateEntryCard.test.tsx", "hidden", "open",
    "kept with undo", "merging with undo", "failed"),
  c("components/ProposalCard.tsx", "ProposalCard", "tests/expenditure/proposal-card-copy.test.tsx", "delta sentence", "pending", "busy",
    "stale", "error"),
];
