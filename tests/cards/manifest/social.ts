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
  {
    path: "components/social/ClubCard.tsx",
    card: "ClubCard",
    states: ["joined with challenge form", "unjoined with report control"],
    renderTest: "tests/social/jados-private-learning.test.tsx",
  },
  {
    path: "components/social/ClubsPanel.tsx",
    card: "ClubsPanel",
    states: ["loaded clubs list", "empty filter state"],
    renderTest: "tests/social/jados-private-learning.test.tsx",
  },
  {
    path: "components/social/CommunityOptInCard.tsx",
    card: "CommunityOptInCard",
    states: ["idle opt-in form", "under-18 lock trigger"],
    renderTest: "tests/social/jados-private-learning.test.tsx",
  },
  {
    path: "components/social/ReportSheet.tsx",
    card: "ReportSheet",
    states: ["reason selection form", "submitted confirmation"],
    renderTest: "tests/social/jados-private-learning.test.tsx",
  },
  {
    path: "components/social/DmPreferencesCard.tsx",
    card: "DmPreferencesCard",
    states: ["collapsed disclosure", "expanded and saved preferences"],
    renderTest: "tests/social/jados-private-learning.test.tsx",
  },
  {
    path: "components/social/OptInSheet.tsx",
    card: "OptInSheet",
    states: ["3-step opt-in stepper with consent beside Join", "under-18 DOB locks cleanly"],
    renderTest: "tests/social/community-gate.test.tsx",
  },
  {
    path: "components/social/PostMediaCard.tsx",
    card: "PostMediaCard",
    states: ["editorial tip poster backdrop", "recipe post with Adapt and Save controls"],
    renderTest: "tests/social/community-gate.test.tsx",
  },
];
