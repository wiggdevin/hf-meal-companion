import { describe, expect, it } from "vitest";
import {
  citiesMatch, decodeCursor, encodeCursor, MAX_FEED_CURSOR_LENGTH, normalizeCity, rankSocialFeed,
  type CandidatePost, type RankViewerContext,
} from "@/lib/social/ranker";
import type { SocialPostView, SocialProfilePublic, Tribe } from "@/lib/social/types";

const NOW_MS = Date.parse("2026-12-12T18:00:00.000Z");
const hoursAgoIso = (h: number) => new Date(NOW_MS - h * 3_600_000).toISOString();

const makeAuthor = (id: string, overrides: Partial<SocialProfilePublic> = {}): SocialProfilePublic => ({
  publicProfileId: id, handle: `user_${id}`, displayName: `User ${id}`, bio: "Meal prep and workouts",
  tribe: "salty", city: null, followerCount: 10, followingCount: 5, badges: [], ...overrides,
});

function makeCandidate(
  id: string,
  authorId: string,
  overrides: Partial<Omit<CandidatePost, "post">> & { post?: Partial<SocialPostView>; author?: Partial<SocialProfilePublic> } = {},
): CandidatePost {
  const author = makeAuthor(authorId, overrides.author);
  const tribe: Tribe = overrides.post?.tribe ?? author.tribe;
  return {
    post: {
      id, author, kind: "recipe", caption: `Post ${id}`, mediaUrl: null, posterUrl: null, mimeType: null, durationSec: null,
      tribe, city: null, tags: ["mealprep"], recipePayload: null, mealCostCents: 650, spectrumScore: 72,
      likeCount: overrides.likeCount ?? 5, commentCount: overrides.commentCount ?? 1, saveCount: overrides.saveCount ?? 2,
      viewerLiked: false, viewerSaved: false, createdAt: hoursAgoIso(36), ...overrides.post,
    },
    status: overrides.status ?? "published", authorIsAdult: overrides.authorIsAdult ?? true,
    completeCount: overrides.completeCount ?? 30, impressionCount: overrides.impressionCount ?? 100,
    likeCount: overrides.likeCount ?? 10, saveCount: overrides.saveCount ?? 2, commentCount: overrides.commentCount ?? 1,
    followFromPostCount: overrides.followFromPostCount ?? 0, shareCount: overrides.shareCount ?? 1,
    quickSkipCount: overrides.quickSkipCount ?? 5, notInterestedCount: overrides.notInterestedCount ?? 0,
    authorQualityPrior: overrides.authorQualityPrior ?? 0.5, coEngagementScore: overrides.coEngagementScore ?? 0,
  };
}

const baseViewer = (overrides: Partial<RankViewerContext> = {}): RankViewerContext => ({
  publicProfileId: "viewer-1", tribe: "salty", city: "Los Angeles", joinedCircleCities: ["Los Angeles"],
  followedIds: new Set(), blockedIds: new Set(), hiddenPostIds: new Set(), seenPostIds: new Set(),
  preferredTags: new Set(["mealprep", "budget"]), ...overrides,
});

describe("city normalization", () => {
  it("normalizes aliases like la <-> Los Angeles without false-matching Atlanta", () => {
    expect(normalizeCity("la")).toBe("los angeles");
    expect(normalizeCity("Los Angeles, CA")).toBe("los angeles");
    expect(citiesMatch("la", "Los Angeles")).toBe(true);
    expect(citiesMatch("LA", "West Los Angeles")).toBe(true);
    expect(citiesMatch("la", "Atlanta")).toBe(false);
    expect(citiesMatch("nyc", "New York, NY")).toBe(true);
  });
});

describe("rankSocialFeed Stage 1 filtering", () => {
  it("excludes blocked authors, hidden posts, seen posts, unpublished posts, and non-adult authors", () => {
    const viewer = baseViewer({ blockedIds: new Set(["blocked-author"]), hiddenPostIds: new Set(["hidden-post"]), seenPostIds: new Set(["seen-post"]) });
    const candidates = [
      makeCandidate("ok-post", "good-author"),
      makeCandidate("blocked-post", "blocked-author"),
      makeCandidate("hidden-post", "good-author-2"),
      makeCandidate("seen-post", "good-author-3"),
      makeCandidate("draft-post", "good-author-4", { status: "held" }),
      makeCandidate("minor-post", "minor-author", { authorIsAdult: false }),
    ];
    expect(rankSocialFeed({ viewer, candidates, nowMs: NOW_MS }).items.map((p) => p.id)).toEqual(["ok-post"]);
  });

  it.each([
    [{ cityFilter: "la" }, ["p-la-salty"]],
    [{ tribeFilter: "sweet" as const }, ["p-nyc-sweet"]],
    [{ tribeFilter: "following" as const }, ["p-la-salty"]],
    [{ tagFilter: "#Budget" }, ["p-la-salty"]],
  ])("applies %o filter accurately", (filter, expected) => {
    const viewer = baseViewer({ followedIds: new Set(["a1"]) });
    const candidates = [
      makeCandidate("p-la-salty", "a1", { post: { tribe: "salty", city: "Los Angeles", tags: ["lunch", "budget"] } }),
      makeCandidate("p-nyc-sweet", "a2", { post: { tribe: "sweet", city: "New York", tags: ["dessert"] } }),
      makeCandidate("p-atl-salty", "a3", { post: { tribe: "salty", city: "Atlanta", tags: ["lunch"] } }),
    ];
    expect(rankSocialFeed({ viewer, candidates, nowMs: NOW_MS, ...filter }).items.map((p) => p.id)).toEqual(expected);
  });
});

describe("rankSocialFeed Stage 2 multi-objective scoring", () => {
  it("boosts high save_recipe + LA city match strongly over generic posts", () => {
    const generic = makeCandidate("generic-post", "a1", { post: { tribe: "sweet", city: "Seattle", tags: ["random"], createdAt: hoursAgoIso(12) }, likeCount: 15, saveCount: 1, completeCount: 25 });
    const laSaved = makeCandidate("la-saved-recipe", "a2", { post: { tribe: "salty", city: "Los Angeles", tags: ["mealprep", "budget"], createdAt: hoursAgoIso(12) }, likeCount: 15, saveCount: 45, completeCount: 60 });
    const penalized = makeCandidate("penalized-post", "a3", { post: { tribe: "salty", city: "Los Angeles", createdAt: hoursAgoIso(12) }, notInterestedCount: 40, quickSkipCount: 50 });
    expect(rankSocialFeed({ viewer: baseViewer(), candidates: [generic, penalized, laSaved], nowMs: NOW_MS }).items.map((p) => p.id))
      .toEqual(["la-saved-recipe", "generic-post", "penalized-post"]);
  });

  it("is strictly deterministic for identical inputs", () => {
    const viewer = baseViewer();
    const candidates = Array.from({ length: 12 }, (_, i) => makeCandidate(`post-${i}`, `author-${i % 4}`, { post: { createdAt: hoursAgoIso(i * 2) }, saveCount: i }));
    const [run1, run2] = [rankSocialFeed({ viewer, candidates, nowMs: NOW_MS }), rankSocialFeed({ viewer, candidates, nowMs: NOW_MS })];
    expect(run1.items.map((p) => p.id)).toEqual(run2.items.map((p) => p.id));
    expect(run1.ranked.map((r) => r.score)).toEqual(run2.ranked.map((r) => r.score));
  });
});

describe("rankSocialFeed Stage 3 diversity, freshness & cursor pagination", () => {
  it("enforces max 2 posts per creator in a 20-item page and prevents adjacent same-author posts when others exist", () => {
    const candidates = [
      ...Array.from({ length: 6 }, (_, i) => makeCandidate(`hot-${i}`, "creator-hot", { post: { createdAt: hoursAgoIso(30 + i) }, saveCount: 80 - i, completeCount: 80 })),
      ...Array.from({ length: 20 }, (_, i) => makeCandidate(`other-${i}`, `creator-${i}`, { post: { createdAt: hoursAgoIso(30 + i) }, saveCount: 20 - (i % 5) })),
    ];
    const page1 = rankSocialFeed({ viewer: baseViewer(), candidates, nowMs: NOW_MS, limit: 20 });
    expect(page1.items).toHaveLength(20);
    expect(page1.items.filter((p) => p.author.publicProfileId === "creator-hot").length).toBeLessThanOrEqual(2);
    for (let i = 1; i < page1.items.length; i += 1) {
      expect(page1.items[i].author.publicProfileId).not.toBe(page1.items[i - 1].author.publicProfileId);
    }
  });

  it("injects at least 1 qualified fresh (<24h) post per 10 items when available", () => {
    const olderPosts = Array.from({ length: 15 }, (_, i) => makeCandidate(`old-${i}`, `old-author-${i}`, { post: { createdAt: hoursAgoIso(48 + i) }, saveCount: 70, completeCount: 80 }));
    const freshPost = makeCandidate("fresh-1", "fresh-author", { post: { createdAt: hoursAgoIso(3), spectrumScore: 70 }, saveCount: 0, likeCount: 1, completeCount: 5 });
    const page = rankSocialFeed({ viewer: baseViewer(), candidates: [...olderPosts, freshPost], nowMs: NOW_MS, limit: 10 });
    expect(page.items).toHaveLength(10);
    expect(page.items.some((p) => p.id === "fresh-1")).toBe(true);
  });

  it("paginates 35 posts cleanly with zero repeats", () => {
    const candidates = Array.from({ length: 35 }, (_, i) => makeCandidate(`post-${String(i).padStart(2, "0")}`, `author-${i % 10}`, { post: { createdAt: hoursAgoIso(i + 1) }, saveCount: 35 - i }));
    const seen = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    while (pages < 10) {
      const res = rankSocialFeed({ viewer: baseViewer(), candidates, nowMs: NOW_MS, limit: 10, cursor });
      pages += 1;
      for (const item of res.items) { expect(seen.has(item.id)).toBe(false); seen.add(item.id); }
      if (!res.nextCursor) break;
      cursor = res.nextCursor;
    }
    expect(seen.size).toBe(35);
    expect(pages).toBeGreaterThanOrEqual(4);
  });

  it("paginates 110 posts across 4 pages with bounded <=256-char O(1) cursor, frozen asOf, and zero drift/repeats", () => {
    const candidates = Array.from({ length: 110 }, (_, i) => makeCandidate(`p-${String(i).padStart(3, "0")}`, `author-${i % 15}`, { post: { createdAt: hoursAgoIso(i + 0.5) }, saveCount: 110 - i }));
    const seen = new Set<string>();
    let cursor: string | undefined;
    const pageSizes: number[] = [];
    let lastAuthor: string | null = null;
    for (let page = 0; page < 4; page += 1) {
      const res = rankSocialFeed({ viewer: baseViewer(), candidates, nowMs: NOW_MS + page * 600_000, limit: 30, cursor });
      pageSizes.push(res.items.length);
      expect(res.totalEligible).toBe(110);
      if (lastAuthor && res.items.length > 0) expect(res.items[0].author.publicProfileId).not.toBe(lastAuthor);
      for (const item of res.items) { expect(seen.has(item.id)).toBe(false); seen.add(item.id); }
      lastAuthor = res.items.at(-1)?.author.publicProfileId ?? lastAuthor;
      if (page < 3) {
        expect(res.nextCursor!.length).toBeLessThanOrEqual(MAX_FEED_CURSOR_LENGTH);
        const decoded = decodeCursor(res.nextCursor!);
        expect(decoded).toMatchObject({ v: 1, offset: (page + 1) * 30, asOf: new Date(NOW_MS).toISOString() });
        expect(decoded!.tailAuthors.length).toBeGreaterThanOrEqual(1);
        expect(decoded!.tailAuthors.length).toBeLessThanOrEqual(2);
        cursor = res.nextCursor!;
      } else expect(res.nextCursor).toBeNull();
    }
    expect(pageSizes).toEqual([30, 30, 30, 20]);
    expect(seen.size).toBe(110);
  });

  it("validates feed cursors strictly and rejects malformed/oversized cursors", () => {
    const asOf = new Date(NOW_MS).toISOString();
    const valid = encodeCursor({ v: 1, offset: 20, asOf, tailAuthors: ["a1", "a2"] });
    expect(valid.length).toBeLessThanOrEqual(MAX_FEED_CURSOR_LENGTH);
    expect(decodeCursor(valid)).toEqual({ v: 1, offset: 20, asOf, tailAuthors: ["a1", "a2"] });

    const b64 = (obj: unknown) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
    for (const bad of [
      "", "not-valid-json", "abc!@#", "a".repeat(257),
      b64({ v: 2, offset: 0, asOf, tailAuthors: [] }), b64({ v: 1, offset: -1, asOf, tailAuthors: [] }),
      b64({ v: 1, offset: 1.5, asOf, tailAuthors: [] }), b64({ v: 1, offset: 0, asOf: "bad-date", tailAuthors: [] }),
      b64({ v: 1, offset: 0, asOf, tailAuthors: ["a", "b", "c"] }), b64({ v: 1, offset: 0, asOf, tailAuthors: [""] }),
    ]) expect(decodeCursor(bad)).toBeNull();

    expect(encodeCursor({ v: 1, offset: 40, asOf, tailAuthors: ["x".repeat(120), "y".repeat(120)] }).length).toBeLessThanOrEqual(MAX_FEED_CURSOR_LENGTH);
    expect(() => rankSocialFeed({ viewer: baseViewer(), candidates: [], nowMs: NOW_MS, cursor: "bad-cursor" })).toThrow(/Invalid feed cursor/);
  });

  it("prefers a non-adjacent fresh post over an adjacent higher-scored fresh post at slot 9 (WARN #11)", () => {
    const olderPosts = Array.from({ length: 9 }, (_, i) => makeCandidate(`old-${i}`, i === 8 ? "author-seam" : `old-author-${i}`, { post: { createdAt: hoursAgoIso(48 + i) }, saveCount: 90 - i, completeCount: 80 }));
    const freshAdj = makeCandidate("fresh-adj", "author-seam", { post: { createdAt: hoursAgoIso(2), spectrumScore: 80 }, saveCount: 10, completeCount: 10 });
    const freshOther = makeCandidate("fresh-other", "fresh-author-b", { post: { createdAt: hoursAgoIso(4), spectrumScore: 70 }, saveCount: 0, completeCount: 5 });
    const page = rankSocialFeed({ viewer: baseViewer(), candidates: [...olderPosts, freshAdj, freshOther], nowMs: NOW_MS, limit: 10 });
    expect(page.items).toHaveLength(10);
    expect(page.items[8].author.publicProfileId).toBe("author-seam");
    expect(page.items[9].id).toBe("fresh-other");
  });
});
