import type { RecipeCredit } from "@/lib/social/recipe";
import type { SharedWorkout } from "@/lib/social/workout";

export type Tribe = "sweet" | "salty"; // sweet = Just A Dash Of Sugar, salty = Just A Dash Of Salt
/** Someone the viewer blocked. No name when they left. */
export type BlockedPerson = { publicProfileId: string; handle: string | null; displayName: string | null };
/** A person in a search: enough to tell who it is and to open the profile. */
export type FoundPerson = Pick<SocialProfilePublic, "publicProfileId" | "handle" | "displayName" | "city"> & { isFollowing: boolean };
export type FlexMetric = "weight_milestone" | "avg_meal_cost" | "active_streak";
export type PostKind = "photo" | "video" | "recipe" | "routine" | "tip";
export type ModerationTextKind = "post" | "comment" | "dm" | "bio";

export const JADAS_QUALITY_GATE_MESSAGE =
  "Sorry, this message does not meet JADOS standards. Try rephrasing your message.";
export const JADAS_SPECTRUM_PASS_THRESHOLD = 45; // integer tenths: 45 === 4.5 / 10.0

export type FlexChip = { metric: FlexMetric; label: string; displayValue: string; windowLabel: string; asOf: string };

export type SocialCircle = {
  id: string; slug: string; name: string; tribe: Tribe | null; city: string | null;
  description: string; memberCount?: number; joined?: boolean;
};

export type SocialProfilePublic = {
  publicProfileId: string; handle: string; displayName: string; bio: string; tribe: Tribe;
  city: string | null; followerCount: number; followingCount: number; isFollowing?: boolean; badges: FlexChip[];
};

/** How a meal stands against the food rules of the person who reads the post. `open`: nobody can say. */
export type MealRuleCheck = { level: "breaks" | "open" | "fits"; text: string };
export type SocialPostView = {
  id: string; author: SocialProfilePublic; kind: PostKind; caption: string;
  mediaUrl: string | null; posterUrl: string | null; mimeType: string | null; durationSec: number | null;
  /** The stored file is a video. An older post of another kind can have one. */
  mediaIsVideo?: boolean;
  tribe: Tribe; city: string | null; tags: string[];
  recipePayload: {
    title: string; kcal?: number | null; proteinG?: number | null; carbsG?: number | null; fatG?: number | null;
    /** The ingredients are for all servings. The calories and macros are for one. */
    ingredients?: { name: string; grams?: number | null }[]; servings?: number | null; steps?: string[];
    credit?: RecipeCredit | null;
  } | null;
  /** What a routine post holds for others to start. */
  workout?: SharedWorkout;
  mealCostCents: number | null; spectrumScore: number;
  likeCount: number; commentCount: number; saveCount: number;
  viewerLiked: boolean; viewerSaved: boolean; createdAt: string;
  /** Absent for a post that is not a meal, and for a reader without food rules. */
  ruleCheck?: MealRuleCheck;
  /** The author changed the text after it was published. */
  edited?: boolean;
};

export type SocialCommentView = {
  id: string; postId: string;
  author: { publicProfileId: string; handle: string; displayName: string; tribe: Tribe };
  body: string; spectrumScore: number; createdAt: string;
};

export type SocialMessageView = {
  id: string; conversationId: string; senderProfileId: string; senderHandle: string; senderDisplayName: string;
  body: string; sharedPostId: string | null; spectrumScore: number; createdAt: string;
};

export type ModerationResult = {
  passed: boolean; spectrumScore: number; domainOk: boolean; visualOk: boolean;
  reasonCodes: string[]; userMessage?: string;
};

export type ClubFocus = "running" | "strength" | "nutrition" | "hybrid" | "recovery";
export type ChallengeMetricKind = "sessions" | "consistency_learning" | "distance_km";
export type ClubMemberRole = "owner" | "member";

export type SocialChallengeView = {
  id: string; clubId: string; title: string; summary: string; metricKind: ChallengeMetricKind;
  startsOn: string; endsOn: string; createdByHandle: string;
  participantCount: number; joined: boolean; createdAt: string;
  /** Workouts, active days or kilometres, by `metricKind`. Null = no goal. */
  target: number | null;
  /** For a challenge that the viewer is in: whether the others in it see the viewer's count, and how many others show theirs. Null on the
   *  phone only, when a change was not answered: then the count may be seen. */
  shown?: boolean | null; othersShown?: number;
  /** Goes along when the viewer shows their count. It is another one after each change. */
  showKey?: string;
  /** What the viewer did, on the page of a club. Null when it could not be read. Absent for a challenge that has not begun or ended long ago. */
  done?: number | null;
};
/** What someone else in a challenge did, which they chose to show. */
export type ChallengeCount = Pick<SocialProfilePublic, "publicProfileId" | "handle" | "displayName"> & { done: number };

export type ClubEventView = {
  id: string; title: string; place: string; note: string;
  /** A moment, and the zone of the phone that planned it. The time is shown the way a clock at the place shows it. */
  startsAt: string; timeZone: string;
  hostHandle: string; cancelled: boolean; going: boolean; goingCount: number;
  /** Who else goes, by name. Empty for a viewer who does not go. */
  with: string[];
  /** Planned by the viewer. Who started the club can cancel it too. */
  mine: boolean; canCancel: boolean;
};

export type SocialClubView = {
  id: string; slug: string; name: string; description: string; focus: ClubFocus;
  creatorHandle: string; creatorDisplayName: string; memberCount: number;
  joined: boolean; viewerRole: ClubMemberRole | null; challenges: SocialChallengeView[]; createdAt: string;
  /** Only on the page of a club, for its members. Null when they could not be read. */
  events?: ClubEventView[] | null;
};

/** Someone in a club, as the other members see them. */
export type ClubMember = Pick<SocialProfilePublic, "publicProfileId" | "handle" | "displayName"> & { role: ClubMemberRole };

export type DmAllowScope = "none" | "mutuals" | "members";
export type DmPreferencesView = { allowDmsFrom: DmAllowScope; dailyCap: number; cooldownSeconds: number; updatedAt: string | null };

export type ModerationReportTargetKind = "post" | "comment" | "message" | "club" | "profile" | "event" | "challenge";
export type ModerationReportReason = "harassment" | "unsafe_diet_advice" | "spam" | "minor_safety" | "impersonation" | "other";
export type ModerationReportStatus = "open" | "reviewing" | "resolved" | "dismissed";
export type ModerationReportView = {
  id: string; targetKind: ModerationReportTargetKind; targetId: string;
  reason: ModerationReportReason; detail: string; status: ModerationReportStatus; createdAt: string;
};

export type ReviewAction = "keep" | "remove" | "suspend" | "restore" | "readmit";
/** One reported thing for the reviewer. `up`: people can see it now; null when it cannot be taken down. `gone`: it is no longer there.
 *  `media` without a `mediaUrl`: there is one, and it could not be loaded. */
export type ReviewItem = {
  targetKind: ModerationReportTargetKind; targetId: string; title: string; text: string;
  media: "photo" | "video" | null; mediaUrl: string | null; posterUrl: string | null; up: boolean | null; gone: boolean; urgent: boolean;
  /** What it said when it was reported, where that is not what it says now. The newest first. */
  earlier: { text: string; at: string }[];
  person: { handle: string; name: string; active: boolean; you: boolean } | null;
  reports: { reason: string; detail: string; at: string }[]; decided?: { action: ReviewAction; at: string };
};
export type ReviewList = { items: ReviewItem[]; total: number };
