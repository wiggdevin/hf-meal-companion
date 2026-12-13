import { JADAS_SPECTRUM_PASS_THRESHOLD, type SocialPostView, type Tribe } from "@/lib/social/types";

export interface ExternalRecommenderPort {
  readonly name: string;
  retrieveCandidates(args: {
    viewerId: string;
    tribe: Tribe;
    city: string | null;
    limit: number;
    excludePostIds: ReadonlySet<string>;
  }): Promise<{ postIds: string[]; scoresByPostId?: Record<string, number> }>;
}

export type RankViewerContext = {
  publicProfileId: string;
  tribe: Tribe;
  city: string | null;
  joinedCircleCities: readonly string[];
  followedIds: ReadonlySet<string>;
  blockedIds: ReadonlySet<string>;
  hiddenPostIds: ReadonlySet<string>;
  seenPostIds: ReadonlySet<string>;
  preferredTags: ReadonlySet<string>;
};

export type CandidatePost = {
  post: SocialPostView;
  status: string;
  authorIsAdult: boolean;
  completeCount: number;
  impressionCount: number;
  likeCount: number;
  saveCount: number;
  commentCount: number;
  followFromPostCount: number;
  shareCount: number;
  quickSkipCount: number;
  notInterestedCount: number;
  authorQualityPrior: number;
  coEngagementScore: number;
};

export type CandidateBucket =
  | "followed"
  | "tribe_or_circle"
  | "city_or_topic"
  | "co_engagement"
  | "explore";

export type RankFeedInput = {
  viewer: RankViewerContext;
  candidates: readonly CandidatePost[];
  nowMs: number;
  tribeFilter?: Tribe | "following" | "for_you";
  cityFilter?: string;
  tagFilter?: string;
  cursor?: string;
  limit?: number;
};

export type RankedSocialItem = {
  post: SocialPostView;
  score: number;
  bucket: CandidateBucket;
  isFresh: boolean;
};

export type RankFeedResult = {
  items: SocialPostView[];
  ranked: RankedSocialItem[];
  nextCursor: string | null;
  totalEligible: number;
};

const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 50;
const HALF_LIFE_HOURS = 72;
const FRESH_WINDOW_HOURS = 24;
const PRIOR_TOTAL = 20;

const CITY_ALIASES: Readonly<Record<string, string>> = {
  la: "los angeles", "l.a.": "los angeles", "los angeles": "los angeles",
  ny: "new york", nyc: "new york", "new york": "new york", "new york city": "new york",
  sf: "san francisco", "san francisco": "san francisco",
  dc: "washington dc", "washington dc": "washington dc", "washington d.c.": "washington dc",
  washington: "washington dc", chi: "chicago", chicago: "chicago",
  atx: "austin", austin: "austin", sea: "seattle", seattle: "seattle",
  mia: "miami", miami: "miami", bos: "boston", boston: "boston",
  den: "denver", denver: "denver", pdx: "portland", portland: "portland",
  sd: "san diego", "san diego": "san diego", phx: "phoenix", phoenix: "phoenix",
  atl: "atlanta", atlanta: "atlanta", dal: "dallas", dfw: "dallas", dallas: "dallas",
  hou: "houston", houston: "houston", phl: "philadelphia", philly: "philadelphia",
  philadelphia: "philadelphia", ldn: "london", london: "london", tor: "toronto", toronto: "toronto",
};

export function normalizeCity(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!trimmed) return null;
  if (Object.hasOwn(CITY_ALIASES, trimmed)) return CITY_ALIASES[trimmed];
  const base = trimmed.split(",")[0]?.trim() ?? "";
  if (!base) return null;
  return Object.hasOwn(CITY_ALIASES, base) ? CITY_ALIASES[base] : base;
}

export function citiesMatch(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const na = normalizeCity(a);
  const nb = normalizeCity(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 4 && nb.length >= 4) {
    return na.includes(nb) || nb.includes(na);
  }
  return false;
}

function normalizeTag(raw: string): string {
  return raw.trim().toLowerCase().replace(/^#+/, "");
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function deterministicUnitFloat(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967296;
}

export const MAX_FEED_CURSOR_LENGTH = 256;

export type FeedCursor = {
  v: 1;
  offset: number;
  asOf: string;
  tailAuthors: string[];
};

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export function decodeCursor(raw: string): FeedCursor | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_FEED_CURSOR_LENGTH) {
    return null;
  }
  if (!BASE64URL_RE.test(raw)) {
    return null;
  }
  try {
    const json = Buffer.from(raw, "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    if (obj.v !== 1) return null;
    if (
      typeof obj.offset !== "number"
      || !Number.isInteger(obj.offset)
      || obj.offset < 0
      || !Number.isSafeInteger(obj.offset)
    ) {
      return null;
    }
    if (
      typeof obj.asOf !== "string"
      || obj.asOf.length === 0
      || obj.asOf.length > 40
      || !ISO_TIMESTAMP_RE.test(obj.asOf)
      || !Number.isFinite(Date.parse(obj.asOf))
    ) {
      return null;
    }
    if (!Array.isArray(obj.tailAuthors) || obj.tailAuthors.length > 2) {
      return null;
    }
    const tailAuthors: string[] = [];
    for (const author of obj.tailAuthors) {
      if (typeof author !== "string" || author.length === 0 || author.length > 80) {
        return null;
      }
      tailAuthors.push(author);
    }
    return {
      v: 1,
      offset: obj.offset,
      asOf: obj.asOf,
      tailAuthors,
    };
  } catch {
    return null;
  }
}

export function encodeCursor(cursor: FeedCursor): string {
  const payload: FeedCursor = {
    v: 1,
    offset: Math.max(0, Math.floor(cursor.offset)),
    asOf: cursor.asOf,
    tailAuthors: cursor.tailAuthors.filter((a) => typeof a === "string" && a.length > 0).slice(-2),
  };
  let encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  while (encoded.length > MAX_FEED_CURSOR_LENGTH && payload.tailAuthors.length > 0) {
    payload.tailAuthors = payload.tailAuthors.slice(1);
    encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  }
  return encoded;
}

function bayesianRate(count: number, priorAlpha: number, impressions: number): number {
  const safeCount = Number.isFinite(count) ? Math.max(0, count) : 0;
  return (safeCount + priorAlpha) / (impressions + PRIOR_TOTAL);
}

type ScoredCandidate = {
  candidate: CandidatePost;
  score: number;
  bucket: CandidateBucket;
  isFresh: boolean;
  createdAtMs: number;
};

function selectPageFromPool(
  pool: ScoredCandidate[],
  limit: number,
  maxPerAuthor: number,
  initialPrevAuthorId: string | null,
): { selected: ScoredCandidate[]; lastAuthorId: string | null } {
  const selected: ScoredCandidate[] = [];
  const authorCounts = new Map<string, number>();
  let prevAuthorId: string | null = initialPrevAuthorId;
  let windowFreshCount = 0;

  while (selected.length < limit && pool.length > 0) {
    const slotIndex = selected.length;
    const windowPos = slotIndex % 10;
    if (windowPos === 0) windowFreshCount = 0;

    const needsFresh = windowPos === 9 && windowFreshCount === 0;
    let pickIdx = -1;

    const findBest = (predicate: (entry: ScoredCandidate) => boolean): number => {
      for (let i = 0; i < pool.length; i += 1) {
        if (predicate(pool[i])) return i;
      }
      return -1;
    };

    const underCap = (entry: ScoredCandidate): boolean => {
      const authorId = entry.candidate.post.author.publicProfileId;
      return (authorCounts.get(authorId) ?? 0) < maxPerAuthor;
    };

    const notAdjacent = (entry: ScoredCandidate): boolean =>
      entry.candidate.post.author.publicProfileId !== prevAuthorId;

    if (needsFresh) {
      // Strictly prefer a fresh post from a non-adjacent author before relaxing author adjacency.
      pickIdx = findBest((e) => e.isFresh && underCap(e) && notAdjacent(e));
      if (pickIdx < 0) pickIdx = findBest((e) => e.isFresh && underCap(e));
    }
    if (pickIdx < 0) {
      pickIdx = findBest((e) => underCap(e) && notAdjacent(e));
    }
    if (pickIdx < 0) {
      pickIdx = findBest(underCap);
    }
    if (pickIdx < 0) {
      break;
    }

    const [chosen] = pool.splice(pickIdx, 1);
    selected.push(chosen);
    const chosenAuthor = chosen.candidate.post.author.publicProfileId;
    authorCounts.set(chosenAuthor, (authorCounts.get(chosenAuthor) ?? 0) + 1);
    prevAuthorId = chosenAuthor;
    if (chosen.isFresh) windowFreshCount += 1;
  }

  return { selected, lastAuthorId: prevAuthorId };
}

export function rankSocialFeed(input: RankFeedInput): RankFeedResult {
  const { viewer, tribeFilter, cityFilter, tagFilter } = input;
  const limit = Math.max(1, Math.min(MAX_PAGE_LIMIT, Math.floor(input.limit ?? DEFAULT_PAGE_LIMIT)));

  let decodedCursor: FeedCursor | null = null;
  if (input.cursor !== undefined && input.cursor.length > 0) {
    decodedCursor = decodeCursor(input.cursor);
    if (!decodedCursor) {
      throw new Error("Invalid feed cursor.");
    }
  }

  const parsedCursorAsOf = decodedCursor ? Date.parse(decodedCursor.asOf) : NaN;
  const effectiveNowMs = Number.isFinite(parsedCursorAsOf)
    ? parsedCursorAsOf
    : Number.isFinite(input.nowMs)
      ? input.nowMs
      : Date.now();
  const asOf = decodedCursor ? decodedCursor.asOf : new Date(effectiveNowMs).toISOString();

  const normalizedPreferredTags = new Set<string>();
  for (const tag of viewer.preferredTags) {
    const clean = normalizeTag(tag);
    if (clean) normalizedPreferredTags.add(clean);
  }
  const normalizedTagFilter = tagFilter ? normalizeTag(tagFilter) : "";
  const normalizedCityFilter = normalizeCity(cityFilter);

  const viewerAffinityCities = [
    cityFilter,
    viewer.city,
    ...viewer.joinedCircleCities,
  ].filter((c): c is string => typeof c === "string" && c.trim().length > 0);

  // Stage 1: Filtering & Candidate Bucket Allocation
  const dedupedById = new Map<string, CandidatePost>();
  for (const candidate of input.candidates) {
    if (!candidate?.post?.id) continue;
    if (!dedupedById.has(candidate.post.id)) {
      dedupedById.set(candidate.post.id, candidate);
    }
  }

  const scored: ScoredCandidate[] = [];
  for (const candidate of dedupedById.values()) {
    const { post } = candidate;
    const authorId = post.author.publicProfileId;

    if (candidate.status !== "published") continue;
    if (candidate.authorIsAdult !== true) continue;
    if (viewer.blockedIds.has(authorId)) continue;
    if (viewer.hiddenPostIds.has(post.id)) continue;
    if (viewer.seenPostIds.has(post.id)) continue;

    if (tribeFilter === "following" && !viewer.followedIds.has(authorId)) continue;
    if ((tribeFilter === "sweet" || tribeFilter === "salty") && post.tribe !== tribeFilter) continue;

    const postCity = post.city ?? post.author.city;
    if (normalizedCityFilter && !citiesMatch(normalizedCityFilter, postCity)) continue;

    const postTags = new Set<string>();
    for (const tag of post.tags) {
      const clean = normalizeTag(tag);
      if (clean) postTags.add(clean);
    }
    if (normalizedTagFilter && !postTags.has(normalizedTagFilter)) continue;

    let overlapCount = 0;
    for (const tag of postTags) {
      if (normalizedPreferredTags.has(tag)) overlapCount += 1;
    }
    const tagOverlapRatio = postTags.size > 0 && normalizedPreferredTags.size > 0
      ? overlapCount / Math.min(postTags.size, normalizedPreferredTags.size)
      : 0;

    const inJoinedCircleCity = postCity !== null
      && viewer.joinedCircleCities.some((c) => citiesMatch(c, postCity));
    const matchesViewerHomeCity = postCity !== null
      && viewer.city !== null
      && citiesMatch(viewer.city, postCity);

    let bucket: CandidateBucket = "explore";
    if (viewer.followedIds.has(authorId)) {
      bucket = "followed";
    } else if (post.tribe === viewer.tribe || inJoinedCircleCity) {
      bucket = "tribe_or_circle";
    } else if (matchesViewerHomeCity || overlapCount > 0) {
      bucket = "city_or_topic";
    } else if (candidate.coEngagementScore > 0) {
      bucket = "co_engagement";
    }

    // Stage 2: Heavy Ranker Multi-Objective Score
    const impressions = Number.isFinite(candidate.impressionCount)
      ? Math.max(0, candidate.impressionCount)
      : 0;
    const pComplete = bayesianRate(candidate.completeCount, 6, impressions);
    const pLike = bayesianRate(candidate.likeCount, 2, impressions);
    const pSave = bayesianRate(candidate.saveCount, 1, impressions);
    const pComment = bayesianRate(candidate.commentCount, 0.5, impressions);
    const pFollow = bayesianRate(candidate.followFromPostCount, 0.2, impressions);
    const pShare = bayesianRate(candidate.shareCount, 0.2, impressions);
    const pQuickSkip = bayesianRate(candidate.quickSkipCount, 2, impressions);
    const pNotInterested = bayesianRate(candidate.notInterestedCount, 0.1, impressions);

    const engagement =
      1.5 * pComplete +
      0.8 * pLike +
      3.0 * pSave +
      1.2 * pComment +
      2.0 * pFollow +
      1.5 * pShare -
      2.5 * pQuickSkip -
      6.0 * pNotInterested;

    const parsedCreatedAt = Date.parse(post.createdAt);
    const createdAtMs = Number.isFinite(parsedCreatedAt) ? parsedCreatedAt : 0;
    const ageHours = Number.isFinite(parsedCreatedAt)
      ? Math.max(0, (effectiveNowMs - parsedCreatedAt) / 3_600_000)
      : 720;

    const timeDecay = Math.exp((-Math.LN2 * ageHours) / HALF_LIFE_HOURS);
    const decayedEngagement = engagement >= 0 ? engagement * timeDecay : engagement;

    const cityAffinityMatch = postCity !== null
      && viewerAffinityCities.some((c) => citiesMatch(c, postCity));

    const affinity =
      0.30 * clamp01(candidate.authorQualityPrior) +
      (post.tribe === viewer.tribe ? 0.25 : 0) +
      0.20 * tagOverlapRatio +
      (cityAffinityMatch ? 0.25 : 0) +
      0.15 * clamp01(candidate.coEngagementScore);

    const isFresh =
      ageHours < FRESH_WINDOW_HOURS &&
      engagement >= 0 &&
      post.spectrumScore >= JADAS_SPECTRUM_PASS_THRESHOLD;

    let explorationJitter = 0;
    if (ageHours < FRESH_WINDOW_HOURS) {
      const u = deterministicUnitFloat(`${viewer.publicProfileId}:${post.id}`);
      explorationJitter = u < 0.05 ? 0.05 : 0.01 * u;
    }

    const score = decayedEngagement + affinity + explorationJitter;
    scored.push({ candidate, score, bucket, isFresh, createdAtMs });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.createdAtMs !== a.createdAtMs) return b.createdAtMs - a.createdAtMs;
    return a.candidate.post.id.localeCompare(b.candidate.post.id);
  });

  // Stage 3: Diversity Re-Ranker & Bounded Cursor Pagination
  const maxPerAuthor = Math.max(2, Math.ceil((2 * limit) / 20));
  const pool = [...scored];
  const offset = decodedCursor?.offset ?? 0;

  let skipped = 0;
  let streamPrevAuthorId: string | null = null;
  while (skipped < offset && pool.length > 0) {
    const stepLimit = Math.min(limit, offset - skipped);
    const step = selectPageFromPool(pool, stepLimit, maxPerAuthor, streamPrevAuthorId);
    if (step.selected.length === 0) break;
    skipped += step.selected.length;
    streamPrevAuthorId = step.lastAuthorId;
  }

  const seamPrevAuthorId =
    decodedCursor && decodedCursor.tailAuthors.length > 0
      ? decodedCursor.tailAuthors[decodedCursor.tailAuthors.length - 1]
      : streamPrevAuthorId;

  const { selected } = selectPageFromPool(pool, limit, maxPerAuthor, seamPrevAuthorId);

  const ranked: RankedSocialItem[] = selected.map((entry) => ({
    post: entry.candidate.post,
    score: entry.score,
    bucket: entry.bucket,
    isFresh: entry.isFresh,
  }));
  const items = ranked.map((entry) => entry.post);

  const hasMore = pool.length > 0 && items.length > 0;
  const tailAuthors = items.slice(-2).map((p) => p.author.publicProfileId);
  const nextCursor = hasMore
    ? encodeCursor({
        v: 1,
        offset: offset + items.length,
        asOf,
        tailAuthors,
      })
    : null;

  return {
    items,
    ranked,
    nextCursor,
    totalEligible: scored.length,
  };
}
