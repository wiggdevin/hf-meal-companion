export type Tribe = "sweet" | "salty"; // "sweet" = Just A Dash Of Sugar, "salty" = Just A Dash Of Salt
export type FlexMetric = "weight_milestone" | "avg_meal_cost" | "active_streak";
export type PostKind = "photo" | "video" | "recipe" | "routine" | "tip";
export type ModerationTextKind = "post" | "comment" | "dm" | "bio";

export const JADAS_QUALITY_GATE_MESSAGE =
  "Sorry, this message does not meet JADOS standards. Try rephrasing your message.";
export const JADAS_SPECTRUM_PASS_THRESHOLD = 45; // integer tenths: 45 === 4.5 / 10.0

export type FlexChip = {
  metric: FlexMetric;
  label: string;
  displayValue: string;
  windowLabel: string;
  asOf: string;
};

export type SocialCircle = {
  id: string;
  slug: string;
  name: string;
  tribe: Tribe | null;
  city: string | null;
  description: string;
  memberCount?: number;
  joined?: boolean;
};

export type SocialProfilePublic = {
  publicProfileId: string;
  handle: string;
  displayName: string;
  bio: string;
  tribe: Tribe;
  city: string | null;
  followerCount: number;
  followingCount: number;
  isFollowing?: boolean;
  badges: FlexChip[];
};

export type SocialPostView = {
  id: string;
  author: SocialProfilePublic;
  kind: PostKind;
  caption: string;
  mediaUrl: string | null;
  posterUrl: string | null;
  mimeType: string | null;
  durationSec: number | null;
  tribe: Tribe;
  city: string | null;
  tags: string[];
  recipePayload: {
    title: string;
    kcal?: number | null;
    proteinG?: number | null;
    carbsG?: number | null;
    fatG?: number | null;
    ingredients?: { name: string; grams?: number | null }[];
    steps?: string[];
  } | null;
  mealCostCents: number | null;
  spectrumScore: number; // 0..100
  likeCount: number;
  commentCount: number;
  saveCount: number;
  viewerLiked: boolean;
  viewerSaved: boolean;
  createdAt: string;
};

export type SocialCommentView = {
  id: string;
  postId: string;
  author: { publicProfileId: string; handle: string; displayName: string; tribe: Tribe };
  body: string;
  spectrumScore: number;
  createdAt: string;
};

export type SocialMessageView = {
  id: string;
  conversationId: string;
  senderProfileId: string;
  senderHandle: string;
  senderDisplayName: string;
  body: string;
  sharedPostId: string | null;
  spectrumScore: number;
  createdAt: string;
};

export type ModerationResult = {
  passed: boolean;
  spectrumScore: number; // 0..100 (45 = 4.5)
  domainOk: boolean;
  visualOk: boolean;
  reasonCodes: string[];
  userMessage?: string;
};
