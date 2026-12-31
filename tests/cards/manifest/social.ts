import { card as c, type CardManifestEntry } from "../manifest";
const R0 = "tests/social/jados-private-learning.test.tsx", R1 = "tests/social/community-ui.test.tsx";
const R2 = "tests/social/community-gate.test.tsx", D = "components/social/";
export const SOCIAL_CARDS: CardManifestEntry[] = [
  c(D + "ProfilePanel.tsx", "ProfilePanel", R1, "editing", "flex chips opted in"),
  c(D + "PostComposerSheet.tsx", "PostComposerSheet", R1, "idle", "quality gate error"),
  c(D + "CommentsSheet.tsx", "CommentsSheet", R1, "loaded", "quality gate error"),
  c(D + "MessagesSheet.tsx", "MessagesSheet", R1, "loaded", "quality gate error"),
  c(D + "AdaptRecipeSheet.tsx", "AdaptRecipeSheet", "tests/social/adapt-recipe-ui.test.tsx", "opens Adapt for me from the meal post",
    "no safe replacement with save disabled", "shows Unknown (never 0) for unknown nutrition"),
  c(D + "ClubCard.tsx", "ClubCard", R0, "joined with challenge form", "unjoined with report control"),
  c(D + "ClubsPanel.tsx", "ClubsPanel", R0, "loaded clubs list", "empty filter state"),
  c(D + "CommunityOptInCard.tsx", "CommunityOptInCard", R0, "idle opt-in form", "under-18 lock trigger"),
  c(D + "ReportSheet.tsx", "ReportSheet", R0, "reason selection form", "submitted confirmation"),
  c(D + "DmPreferencesCard.tsx", "DmPreferencesCard", R0, "collapsed disclosure", "expanded and saved preferences"),
  c(D + "OptInSheet.tsx", "OptInSheet", R2, "3-step opt-in stepper with consent beside Join", "under-18 DOB locks cleanly"),
  c(D + "FindPeopleSheet.tsx", "FindPeopleSheet", "tests/social/community-people-ui.test.tsx", "starts with the people followed", "searches after a pause"),
  c(D + "PostMediaCard.tsx", "PostMediaCard", R2, "editorial tip poster backdrop", "recipe post with Adapt and Save controls"),
];
