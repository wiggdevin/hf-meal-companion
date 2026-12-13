/**
 * Card manifest shard `social` (Lane D: JADOS Community UI).
 *
 * Data, not a test: `tests/cards/manifest.ts` concatenates every shard into `CARD_MANIFEST`, and
 * `tests/cards/inventory.test.ts` reads it.
 */
import type { CardManifestEntry } from "../manifest";

export const SOCIAL_CARDS: CardManifestEntry[] = [
  {
    path: "components/social/ProfilePanel.tsx",
    card: "ProfilePanel",
    states: ["editing", "flex chips opted in"],
    renderTest: "tests/social/community-ui.test.tsx",
  },
  {
    path: "components/social/PostComposerSheet.tsx",
    card: "PostComposerSheet",
    states: ["idle", "quality gate error"],
    renderTest: "tests/social/community-ui.test.tsx",
  },
  {
    path: "components/social/CommentsSheet.tsx",
    card: "CommentsSheet",
    states: ["loaded", "quality gate error"],
    renderTest: "tests/social/community-ui.test.tsx",
  },
  {
    path: "components/social/MessagesSheet.tsx",
    card: "MessagesSheet",
    states: ["loaded", "quality gate error"],
    renderTest: "tests/social/community-ui.test.tsx",
  },
  {
    path: "components/social/AdaptRecipeSheet.tsx",
    card: "AdaptRecipeSheet",
    states: ["opens Adapt for me from the meal post", "no safe replacement with save disabled",
      "shows Unknown (never 0) for unknown nutrition"],
    renderTest: "tests/social/adapt-recipe-ui.test.tsx",
  },
];
