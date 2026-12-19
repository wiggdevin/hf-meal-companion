import { JADAS_SPECTRUM_PASS_THRESHOLD, type SocialPostView, type Tribe } from "@/lib/social/types";

export interface ExternalRecommenderPort {
  readonly name: string;
  retrieveCandidates(args: {
    viewerId: string; tribe: Tribe; city: string | null; limit: number; excludePostIds: ReadonlySet<string>;
  }): Promise<{ postIds: string[]; scoresByPostId?: Record<string, number> }>;
}

export type RankViewerContext = {
  publicProfileId: string; tribe: Tribe; city: string | null; joinedCircleCities: readonly string[];
  followedIds: ReadonlySet<string>; blockedIds: ReadonlySet<string>; hiddenPostIds: ReadonlySet<string>;
  seenPostIds: ReadonlySet<string>; preferredTags: ReadonlySet<string>;
};

export type CandidatePost = {
  post: SocialPostView; status: string; authorIsAdult: boolean;
  completeCount: number; impressionCount: number; likeCount: number; saveCount: number;
  commentCount: number; followFromPostCount: number; shareCount: number;
  quickSkipCount: number; notInterestedCount: number;
  authorQualityPrior: number; coEngagementScore: number;
};

export type CandidateBucket = "followed" | "tribe_or_circle" | "city_or_topic" | "co_engagement" | "explore";

export type RankFeedInput = {
  viewer: RankViewerContext; candidates: readonly CandidatePost[]; nowMs: number;
  tribeFilter?: Tribe | "following" | "for_you"; cityFilter?: string; tagFilter?: string;
  cursor?: string; limit?: number;
};

export type RankedSocialItem = { post: SocialPostView; score: number; bucket: CandidateBucket; isFresh: boolean };
export type RankFeedResult = { items: SocialPostView[]; ranked: RankedSocialItem[]; nextCursor: string | null; totalEligible: number };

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
  return !base ? null : Object.hasOwn(CITY_ALIASES, base) ? CITY_ALIASES[base] : base;
}

export function citiesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizeCity(a);
  const nb = normalizeCity(b);
  if (!na || !nb) return false;
  return na === nb || (na.length >= 4 && nb.length >= 4 && (na.includes(nb) || nb.includes(na)));
}

const normalizeTag = (raw: string): string => raw.trim().toLowerCase().replace(/^#+/, "");
const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const bayesianRate = (count: number, alpha: number, impressions: number): number =>
  ((Number.isFinite(count) ? Math.max(0, count) : 0) + alpha) / (impressions + PRIOR_TOTAL);

function deterministicUnitFloat(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967296;
}

export const MAX_FEED_CURSOR_LENGTH = 256;
export type FeedCursor = { v: 1; offset: number; asOf: string; tailAuthors: string[]; beforeId?: string };

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export function decodeCursor(raw: string): FeedCursor | null {
  if (typeof raw !== "string" || !raw || raw.length > MAX_FEED_CURSOR_LENGTH || !BASE64URL_RE.test(raw)) {
    return null;
  }
  try {
    const obj = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Record<string, unknown> | null;
    if (!obj || typeof obj !== "object" || Array.isArray(obj) || obj.v !== 1) return null;
    if (typeof obj.offset !== "number" || !Number.isInteger(obj.offset) || obj.offset < 0 || !Number.isSafeInteger(obj.offset)) return null;
    if (typeof obj.asOf !== "string" || !obj.asOf || obj.asOf.length > 40 || !ISO_TIMESTAMP_RE.test(obj.asOf) || !Number.isFinite(Date.parse(obj.asOf))) return null;
    if (!Array.isArray(obj.tailAuthors) || obj.tailAuthors.length > 2) return null;
    const tailAuthors: string[] = [];
    for (const a of obj.tailAuthors) {
      if (typeof a !== "string" || !a || a.length > 80) return null;
      tailAuthors.push(a);
    }
    const cursor: FeedCursor = { v: 1, offset: obj.offset, asOf: obj.asOf, tailAuthors };
    if (obj.beforeId !== undefined) {
      if (typeof obj.beforeId !== "string" || !obj.beforeId || obj.beforeId.length > 80) return null;
      cursor.beforeId = obj.beforeId;
    }
    return cursor;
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
    ...(cursor.beforeId ? { beforeId: cursor.beforeId } : {}),
  };
  let encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  while (encoded.length > MAX_FEED_CURSOR_LENGTH && payload.tailAuthors.length > 0) {
    payload.tailAuthors = payload.tailAuthors.slice(1);
    encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  }
  return encoded;
}

type ScoredCandidate = { candidate: CandidatePost; score: number; bucket: CandidateBucket; isFresh: boolean; createdAtMs: number };

function selectPageFromPool(
  pool: ScoredCandidate[],
  limit: number,
  maxPerAuthor: number,
  initialPrevAuthorId: string | null,
): { selected: ScoredCandidate[]; lastAuthorId: string | null } {
  const selected: ScoredCandidate[] = [];
  const authorCounts = new Map<string, number>();
  let prevAuthorId = initialPrevAuthorId;
  let windowFreshCount = 0;

  const underCap = (e: ScoredCandidate) => (authorCounts.get(e.candidate.post.author.publicProfileId) ?? 0) < maxPerAuthor;
  const notAdj = (e: ScoredCandidate) => e.candidate.post.author.publicProfileId !== prevAuthorId;

  while (selected.length < limit && pool.length > 0) {
    const windowPos = selected.length % 10;
    if (windowPos === 0) windowFreshCount = 0;
    let pickIdx = -1;
    // Slot 9 requires a fresh post when the 10-post window has none; prefer a non-adjacent author.
    if (windowPos === 9 && windowFreshCount === 0) {
      pickIdx = pool.findIndex((e) => e.isFresh && underCap(e) && notAdj(e));
      if (pickIdx < 0) pickIdx = pool.findIndex((e) => e.isFresh && underCap(e));
    }
    if (pickIdx < 0) pickIdx = pool.findIndex((e) => underCap(e) && notAdj(e));
    if (pickIdx < 0) pickIdx = pool.findIndex(underCap);
    if (pickIdx < 0) break;

    const [chosen] = pool.splice(pickIdx, 1);
    selected.push(chosen);
    prevAuthorId = chosen.candidate.post.author.publicProfileId;
    authorCounts.set(prevAuthorId, (authorCounts.get(prevAuthorId) ?? 0) + 1);
    if (chosen.isFresh) windowFreshCount += 1;
  }
  return { selected, lastAuthorId: prevAuthorId };
}

export function rankSocialFeed(input: RankFeedInput): RankFeedResult {
  const { viewer, tribeFilter, cityFilter, tagFilter } = input;
  const limit = Math.max(1, Math.min(MAX_PAGE_LIMIT, Math.floor(input.limit ?? DEFAULT_PAGE_LIMIT)));
  const decodedCursor = input.cursor ? decodeCursor(input.cursor) : null;
  if (input.cursor && !decodedCursor) throw new Error("Invalid feed cursor.");

  const cursorAsOfMs = decodedCursor ? Date.parse(decodedCursor.asOf) : NaN;
  const effectiveNowMs = Number.isFinite(cursorAsOfMs) ? cursorAsOfMs : Number.isFinite(input.nowMs) ? input.nowMs : Date.now();
  const asOf = decodedCursor ? decodedCursor.asOf : new Date(effectiveNowMs).toISOString();

  const preferredTags = new Set([...viewer.preferredTags].map(normalizeTag).filter(Boolean));
  const tagNeed = tagFilter ? normalizeTag(tagFilter) : "";
  const cityNeed = normalizeCity(cityFilter);
  const affinityCities = [cityFilter, viewer.city, ...viewer.joinedCircleCities].filter((c): c is string => Boolean(c?.trim()));

  const deduped = new Map<string, CandidatePost>();
  for (const c of input.candidates) {
    if (c?.post?.id && !deduped.has(c.post.id)) deduped.set(c.post.id, c);
  }

  const scored: ScoredCandidate[] = [];
  for (const candidate of deduped.values()) {
    const { post } = candidate;
    const authorId = post.author.publicProfileId;
    if (
      candidate.status !== "published"
      || candidate.authorIsAdult !== true
      || viewer.blockedIds.has(authorId)
      || viewer.hiddenPostIds.has(post.id)
      || viewer.seenPostIds.has(post.id)
      || (tribeFilter === "following" && !viewer.followedIds.has(authorId))
      || ((tribeFilter === "sweet" || tribeFilter === "salty") && post.tribe !== tribeFilter)
    ) continue;

    const postCity = post.city ?? post.author.city;
    if (cityNeed && !citiesMatch(cityNeed, postCity)) continue;

    const postTags = new Set(post.tags.map(normalizeTag).filter(Boolean));
    if (tagNeed && !postTags.has(tagNeed)) continue;

    let overlap = 0;
    for (const tag of postTags) if (preferredTags.has(tag)) overlap += 1;
    const tagRatio = postTags.size > 0 && preferredTags.size > 0 ? overlap / Math.min(postTags.size, preferredTags.size) : 0;

    const inCircleCity = postCity !== null && viewer.joinedCircleCities.some((c) => citiesMatch(c, postCity));
    const matchesHomeCity = postCity !== null && viewer.city !== null && citiesMatch(viewer.city, postCity);
    const bucket: CandidateBucket = viewer.followedIds.has(authorId)
      ? "followed"
      : post.tribe === viewer.tribe || inCircleCity
        ? "tribe_or_circle"
        : matchesHomeCity || overlap > 0
          ? "city_or_topic"
          : candidate.coEngagementScore > 0 ? "co_engagement" : "explore";

    const imp = Number.isFinite(candidate.impressionCount) ? Math.max(0, candidate.impressionCount) : 0;
    const engagement =
      1.5 * bayesianRate(candidate.completeCount, 6, imp)
      + 0.8 * bayesianRate(candidate.likeCount, 2, imp)
      + 3.0 * bayesianRate(candidate.saveCount, 1, imp)
      + 1.2 * bayesianRate(candidate.commentCount, 0.5, imp)
      + 2.0 * bayesianRate(candidate.followFromPostCount, 0.2, imp)
      + 1.5 * bayesianRate(candidate.shareCount, 0.2, imp)
      - 2.5 * bayesianRate(candidate.quickSkipCount, 2, imp)
      - 6.0 * bayesianRate(candidate.notInterestedCount, 0.1, imp);

    const parsedCreatedAt = Date.parse(post.createdAt);
    const createdAtMs = Number.isFinite(parsedCreatedAt) ? parsedCreatedAt : 0;
    const ageHours = Number.isFinite(parsedCreatedAt) ? Math.max(0, (effectiveNowMs - parsedCreatedAt) / 3_600_000) : 720;
    const decayedEngagement = engagement >= 0 ? engagement * Math.exp((-Math.LN2 * ageHours) / HALF_LIFE_HOURS) : engagement;
    const cityAffinity = postCity !== null && affinityCities.some((c) => citiesMatch(c, postCity));
    const affinity = 0.30 * clamp01(candidate.authorQualityPrior)
      + (post.tribe === viewer.tribe ? 0.25 : 0)
      + 0.20 * tagRatio
      + (cityAffinity ? 0.25 : 0)
      + 0.15 * clamp01(candidate.coEngagementScore);
    const isFresh = ageHours < FRESH_WINDOW_HOURS && engagement >= 0 && post.spectrumScore >= JADAS_SPECTRUM_PASS_THRESHOLD;
    const u = ageHours < FRESH_WINDOW_HOURS ? deterministicUnitFloat(`${viewer.publicProfileId}:${post.id}`) : 0;
    const jitter = ageHours < FRESH_WINDOW_HOURS ? (u < 0.05 ? 0.05 : 0.01 * u) : 0;

    scored.push({ candidate, score: decayedEngagement + affinity + jitter, bucket, isFresh, createdAtMs });
  }

  scored.sort((a, b) =>
    b.score - a.score || b.createdAtMs - a.createdAtMs || a.candidate.post.id.localeCompare(b.candidate.post.id),
  );

  const maxPerAuthor = Math.max(2, Math.ceil((2 * limit) / 20));
  const pool = [...scored];
  const offset = decodedCursor?.offset ?? 0;
  let skipped = 0;
  let streamPrevAuthorId: string | null = null;
  while (skipped < offset && pool.length > 0) {
    const step = selectPageFromPool(pool, Math.min(limit, offset - skipped), maxPerAuthor, streamPrevAuthorId);
    if (step.selected.length === 0) break;
    skipped += step.selected.length;
    streamPrevAuthorId = step.lastAuthorId;
  }

  const seamAuthor = decodedCursor?.tailAuthors.at(-1) ?? streamPrevAuthorId;
  const { selected } = selectPageFromPool(pool, limit, maxPerAuthor, seamAuthor);
  const ranked: RankedSocialItem[] = selected.map((e) => ({ post: e.candidate.post, score: e.score, bucket: e.bucket, isFresh: e.isFresh }));
  const items = ranked.map((r) => r.post);
  const nextCursor = pool.length > 0 && items.length > 0
    ? encodeCursor({
        v: 1,
        offset: offset + items.length,
        asOf,
        tailAuthors: items.slice(-2).map((p) => p.author.publicProfileId),
        ...(decodedCursor?.beforeId ? { beforeId: decodedCursor.beforeId } : {}),
      })
    : null;

  return { items, ranked, nextCursor, totalEligible: scored.length };
}
