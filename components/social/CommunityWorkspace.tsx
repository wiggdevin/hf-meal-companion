"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AnimatePresence, MotionConfig } from "motion/react";
import CommunityTop from "@/components/jados/CommunityTop";
import Discover from "@/components/jados/Discover";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import PageTitle from "@/components/ui/PageTitle";
import SearchField from "@/components/ui/SearchField";
import Tag from "@/components/ui/Tag";
import { lazySheet, useIdlePreload } from "@/components/ui/lazy-sheet";
import CommunityFeed from "@/components/social/CommunityFeed";
import PostComposerSheet from "@/components/social/PostComposerSheet";
import ProfilePanel, { LeaveCommunityControl } from "@/components/social/ProfilePanel";
import CommentsSheet from "@/components/social/CommentsSheet";
import MessagesSheet from "@/components/social/MessagesSheet";
import {
  clearStashedTribePreference,
  readStashedTribePreference,
} from "@/components/social/tribe-preference";
import {
  getCircles,
  getSocialFeed,
  getSocialMe,
  interactPost,
  isAdultRequiredError,
  isSocialRevocationError,
  onSocialRevocation,
  saveSocialProfile,
  SocialApiError,
  withdrawSocialPost,
  type FeedTab,
  type SocialMeResponse,
} from "@/components/social/social-client";
import {
  currentAccountOrNull,
  onAccountGone,
  onAccountReady,
  type AccountHandle,
} from "@/lib/device/account";
import { isVerifiedAdult } from "@/lib/social/adult";
import type { SocialCircle, SocialPostView, SocialProfilePublic, Tribe } from "@/lib/social/types";

const AdaptRecipeSheet = lazySheet(
  () => import("@/components/social/AdaptRecipeSheet"),
  "Adapt for me",
);
const LAZY_SHEETS = [AdaptRecipeSheet];

const QUICK_CIRCLES: { slug: string; label: string; city?: string }[] = [
  { slug: "la-lunches", label: "Healthy Lunches in LA", city: "Los Angeles" },
  { slug: "under-8-meals", label: "Under $8 Meals" },
  { slug: "fitness-routines", label: "Fitness Routines" },
  { slug: "high-protein-recipes", label: "High-Protein Recipes" },
];

function feedQueryParams(tab: FeedTab, activeCircle: string | null, rawSearch: string) {
  const trimmed = rawSearch.trim();
  let circle = activeCircle ?? undefined;
  let city: string | undefined;
  let tag: string | undefined;
  if (trimmed) {
    if (trimmed.startsWith("#")) {
      tag = trimmed.slice(1).toLowerCase();
    } else if (/^under\s*\$?8/i.test(trimmed)) {
      circle = circle ?? "under-8-meals";
    } else if (trimmed.includes("-")) {
      tag = trimmed.toLowerCase();
    } else {
      city = trimmed;
    }
  }
  return { filter: tab, circle, city, tag };
}

function todayIsoLocal(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export default function CommunityWorkspace() {
  const [me, setMe] = useState<SocialMeResponse | null>(null);
  const [meLoading, setMeLoading] = useState(true);
  const [meError, setMeError] = useState<string | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [leftNotice, setLeftNotice] = useState<string | null>(null);
  const leftNoticeRef = useRef<HTMLDivElement | null>(null);

  const [posts, setPosts] = useState<SocialPostView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [settledFeedKey, setSettledFeedKey] = useState<string | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [feedErrorKind, setFeedErrorKind] = useState<"initial" | "more">("initial");
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionErrorAdaptPost, setActionErrorAdaptPost] = useState<SocialPostView | null>(null);
  const [circles, setCircles] = useState<SocialCircle[]>([]);
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const sessionEpochRef = useRef(0);
  const feedEpochRef = useRef(0);

  const [tab, setTab] = useState<FeedTab>("for_you");
  const [activeCircle, setActiveCircle] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const canLoadFeed = Boolean(me?.adultVerified && me.socialOptedIn && me.hasProfile);
  const currentFeedKey = `${tab}:${activeCircle ?? ""}:${searchQuery.trim()}`;
  const feedLoading = canLoadFeed && settledFeedKey !== currentFeedKey;

  // Opt-in / 18+ age gate state
  const [birthDate, setBirthDate] = useState("");
  const [handle, setHandle] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [tribe, setTribe] = useState<Tribe>("sweet");
  const [city, setCity] = useState("");
  const [optInBusy, setOptInBusy] = useState(false);
  const [optInError, setOptInError] = useState<string | null>(null);
  const [minorLocked, setMinorLocked] = useState(false);

  // Panels / Sheets
  const [savedOnly, setSavedOnly] = useState(false);
  const visiblePosts = savedOnly ? posts.filter((post) => post.viewerSaved) : posts;
  const [showProfile, setShowProfile] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [commentPost, setCommentPost] = useState<SocialPostView | null>(null);
  const [adaptPost, setAdaptPost] = useState<SocialPostView | null>(null);
  const [dmOpen, setDmOpen] = useState(false);
  const [dmPost, setDmPost] = useState<SocialPostView | null>(null);
  const [dmRecipient, setDmRecipient] = useState<SocialProfilePublic | null>(null);

  useIdlePreload(LAZY_SHEETS);

  const clearSocialState = useCallback(() => {
    sessionEpochRef.current += 1;
    setSessionEpoch(sessionEpochRef.current);
    feedEpochRef.current += 1;
    setPosts([]);
    setNextCursor(null);
    setLoadingMore(false);
    setSettledFeedKey(null);
    setFeedError(null);
    setFeedErrorKind("initial");
    setActionError(null);
    setActionErrorAdaptPost(null);
    setCircles([]);
    setShowProfile(false);
    setSavedOnly(false);
    setComposerOpen(false);
    setCommentPost(null);
    setAdaptPost(null);
    setDmOpen(false);
    setDmPost(null);
    setDmRecipient(null);
  }, []);

  const handleSocialRevocation = useCallback((error: SocialApiError) => {
    clearSocialState();
    setMe((prev) =>
      prev
        ? {
            ...prev,
            adultVerified: isAdultRequiredError(error) ? false : prev.adultVerified,
            socialOptedIn: error.code === "social_opt_in_required" ? false : prev.socialOptedIn,
            hasProfile: false,
            profile: null,
            avatarUrl: null,
            badges: [],
          }
        : null,
    );
    if (isAdultRequiredError(error)) {
      setMinorLocked(true);
    }
    setMeError(null);
    setAccessError(error.message);
    setMeLoading(false);
  }, [clearSocialState]);

  const handleCommunityLeft = useCallback(() => {
    clearSocialState();
    setMe((prev) =>
      prev
        ? {
            ...prev,
            socialOptedIn: false,
            hasProfile: false,
            profile: null,
            avatarUrl: null,
            consents: {
              weight_milestone: false,
              avg_meal_cost: false,
              active_streak: false,
            },
            badges: [],
          }
        : null,
    );
    setMeError(null);
    setAccessError(null);
    setOptInError(null);
    setLeftNotice("You left the community. Nothing was deleted — you can come back any time.");
    setMeLoading(false);
  }, [clearSocialState]);

  const applySocialMe = useCallback((data: SocialMeResponse) => {
    const active = Boolean(data.adultVerified && data.socialOptedIn && data.hasProfile && data.profile);
    if (!active) {
      clearSocialState();
    } else {
      setMinorLocked(false);
      setLeftNotice(null);
    }
    setAccessError(null);
    setMe(data);
    setMeError(null);
    if (data.profile) {
      setTribe(data.profile.tribe);
    } else if (data.tribe) {
      setTribe(data.tribe);
    } else {
      const stashed = readStashedTribePreference();
      if (stashed) setTribe(stashed);
    }
    if (active) {
      const sessionEpoch = sessionEpochRef.current;
      void getCircles()
        .then((res) => {
          if (sessionEpochRef.current === sessionEpoch) setCircles(res.circles);
        })
        .catch(() => {});
    }
  }, [clearSocialState]);

  const fetchAccountSocial = useCallback(async (account: AccountHandle | null) => {
    if (!account) {
      setMeLoading(false);
      return;
    }
    // A reply that started before a leave, a revocation or an account change is out of date.
    const epoch = sessionEpochRef.current;
    try {
      const data = await getSocialMe();
      if (sessionEpochRef.current === epoch) applySocialMe(data);
    } catch (cause) {
      if (sessionEpochRef.current === epoch && !isSocialRevocationError(cause)) {
        setMeError(cause instanceof Error ? cause.message : "Could not load JADOS Community.");
      }
    } finally {
      setMeLoading(false);
    }
  }, [applySocialMe]);

  useEffect(() => {
    let live = true;
    const unrevoke = onSocialRevocation((error) => {
      if (live) handleSocialRevocation(error);
    });
    const loadFor = (account: AccountHandle | null) => {
      if (!account) return;
      const epoch = sessionEpochRef.current;
      const current = () => live && sessionEpochRef.current === epoch;
      void getSocialMe()
        .then((data) => {
          if (current()) applySocialMe(data);
        })
        .catch((cause) => {
          if (current() && !isSocialRevocationError(cause)) {
            setMeError(cause instanceof Error ? cause.message : "Could not load JADOS Community.");
          }
        })
        .finally(() => {
          if (live) setMeLoading(false);
        });
    };
    const existing = currentAccountOrNull();
    if (existing) loadFor(existing);
    const unready = onAccountReady((h) => {
      loadFor(h);
    });
    const ungone = onAccountGone(() => {
      clearSocialState();
      setMe(null);
      setMinorLocked(false);
      setAccessError(null);
      setLeftNotice(null);
      setMeError(null);
      setOptInError(null);
    });
    return () => {
      live = false;
      unrevoke();
      unready();
      ungone();
    };
  }, [applySocialMe, clearSocialState, handleSocialRevocation]);

  useEffect(() => {
    if (leftNotice) {
      leftNoticeRef.current?.focus();
    }
  }, [leftNotice]);

  const resetFeedState = useCallback(() => {
    feedEpochRef.current += 1;
    setPosts([]);
    setNextCursor(null);
    setLoadingMore(false);
    setFeedError(null);
    setFeedErrorKind("initial");
    setActionError(null);
    setActionErrorAdaptPost(null);
  }, []);

  const fetchFeed = useCallback(async () => {
    if (!canLoadFeed) return;
    const key = `${tab}:${activeCircle ?? ""}:${searchQuery.trim()}`;
    const epoch = ++feedEpochRef.current;
    try {
      const res = await getSocialFeed(feedQueryParams(tab, activeCircle, searchQuery));
      if (feedEpochRef.current !== epoch) return;
      setPosts(res.items);
      setNextCursor(res.nextCursor ?? null);
      setLoadingMore(false);
      setFeedError(null);
      setFeedErrorKind("initial");
    } catch (cause) {
      if (feedEpochRef.current !== epoch) return;
      setFeedErrorKind("initial");
      setFeedError(cause instanceof Error ? cause.message : "Could not load feed.");
    } finally {
      if (feedEpochRef.current === epoch) {
        setSettledFeedKey(key);
      }
    }
  }, [canLoadFeed, tab, activeCircle, searchQuery]);

  useEffect(() => {
    if (!canLoadFeed) return;
    let live = true;
    const key = `${tab}:${activeCircle ?? ""}:${searchQuery.trim()}`;
    const epoch = ++feedEpochRef.current;
    void getSocialFeed(feedQueryParams(tab, activeCircle, searchQuery))
      .then((res) => {
        if (!live || feedEpochRef.current !== epoch) return;
        setPosts(res.items);
        setNextCursor(res.nextCursor ?? null);
        setLoadingMore(false);
        setFeedError(null);
        setFeedErrorKind("initial");
      })
      .catch((cause) => {
        if (live && feedEpochRef.current === epoch) {
          setFeedErrorKind("initial");
          setFeedError(cause instanceof Error ? cause.message : "Could not load feed.");
        }
      })
      .finally(() => {
        if (live && feedEpochRef.current === epoch) {
          setSettledFeedKey(key);
        }
      });
    return () => { live = false; };
  }, [canLoadFeed, tab, activeCircle, searchQuery]);

  async function handleLoadMore() {
    if (!canLoadFeed || !nextCursor || loadingMore || feedLoading) return;
    const epoch = feedEpochRef.current;
    setLoadingMore(true);
    setFeedError(null);
    try {
      const res = await getSocialFeed({
        ...feedQueryParams(tab, activeCircle, searchQuery),
        cursor: nextCursor,
      });
      if (feedEpochRef.current !== epoch) return;
      setPosts((prev) => {
        const seenIds = new Set(prev.map((p) => p.id));
        const appended = res.items.filter((p) => !seenIds.has(p.id));
        return appended.length > 0 ? [...prev, ...appended] : prev;
      });
      setNextCursor(res.nextCursor ?? null);
      setFeedErrorKind("initial");
    } catch (cause) {
      if (feedEpochRef.current === epoch) {
        setFeedErrorKind("more");
        setFeedError(cause instanceof Error ? cause.message : "Could not load more posts.");
      }
    } finally {
      if (feedEpochRef.current === epoch) {
        setLoadingMore(false);
      }
    }
  }

  async function handleOptInSubmit(event: FormEvent) {
    event.preventDefault();
    if (optInBusy) return;
    setOptInError(null);
    setAccessError(null);
    if (!birthDate) {
      setOptInError("Enter your full date of birth to confirm 18+ eligibility.");
      return;
    }
    if (!isVerifiedAdult(birthDate, todayIsoLocal())) {
      setMinorLocked(true);
      return;
    }
    const cleanHandle = handle.trim().toLowerCase().replace(/^@/, "");
    if (!/^[a-z0-9_]{3,24}$/.test(cleanHandle)) {
      setOptInError("Handle must be 3–24 lowercase letters, numbers, or underscores.");
      return;
    }
    if (!displayName.trim()) {
      setOptInError("Enter a display name.");
      return;
    }

    setOptInBusy(true);
    const epoch = sessionEpochRef.current;
    try {
      const cleanCity = city.trim();
      const saved = await saveSocialProfile({
        birthDate,
        handle: cleanHandle,
        displayName: displayName.trim(),
        tribe,
        ...(cleanCity ? { city: cleanCity } : {}),
        consents: {
          weight_milestone: false,
          avg_meal_cost: false,
          active_streak: false,
        },
      });
      clearStashedTribePreference();
      if (sessionEpochRef.current === epoch) applySocialMe(saved);
      // Something changed the session while this saved: ask the server which state is true now.
      else await fetchAccountSocial(currentAccountOrNull());
    } catch (cause) {
      if (sessionEpochRef.current === epoch && !isSocialRevocationError(cause)) {
        setOptInError(cause instanceof Error ? cause.message : "Could not complete opt-in.");
      }
    } finally {
      setOptInBusy(false);
    }
  }

  async function handleLike(post: SocialPostView) {
    const nextLiked = !post.viewerLiked;
    const epoch = feedEpochRef.current;
    setActionError(null);
    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id
          ? { ...p, viewerLiked: nextLiked, likeCount: Math.max(0, p.likeCount + (nextLiked ? 1 : -1)) }
          : p,
      ),
    );
    try {
      await interactPost(post.id, { action: nextLiked ? "like" : "unlike" });
    } catch (cause) {
      if (feedEpochRef.current !== epoch) return;
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id
            ? { ...p, viewerLiked: post.viewerLiked, likeCount: post.likeCount }
            : p,
        ),
      );
      setActionError(cause instanceof Error ? cause.message : "Could not update like.");
    }
  }

  async function handleSaveRecipe(post: SocialPostView) {
    if (post.viewerSaved || !post.recipePayload?.ingredients?.length) return;
    const epoch = feedEpochRef.current;
    setActionError(null);
    setActionErrorAdaptPost(null);
    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id
          ? { ...p, viewerSaved: true, saveCount: p.saveCount + 1 }
          : p,
      ),
    );
    try {
      await interactPost(post.id, { action: "save_recipe" });
    } catch (cause) {
      if (feedEpochRef.current !== epoch) return;
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id
            ? { ...p, viewerSaved: post.viewerSaved, saveCount: post.saveCount }
            : p,
        ),
      );
      setActionError(cause instanceof Error ? cause.message : "Could not save recipe.");
      if (
        cause instanceof SocialApiError
        && (cause.code === "recipe_policy_blocked" || cause.code === "recipe_unverified")
      ) {
        setActionErrorAdaptPost(post);
      }
    }
  }

  async function handleFollow(post: SocialPostView) {
    const nextFollowing = !post.author.isFollowing;
    const epoch = feedEpochRef.current;
    setActionError(null);
    setPosts((prev) =>
      prev.map((p) =>
        p.author.publicProfileId === post.author.publicProfileId
          ? { ...p, author: { ...p.author, isFollowing: nextFollowing } }
          : p,
      ),
    );
    try {
      await interactPost(post.id, { action: nextFollowing ? "follow" : "unfollow" });
    } catch (cause) {
      if (feedEpochRef.current !== epoch) return;
      setPosts((prev) =>
        prev.map((p) =>
          p.author.publicProfileId === post.author.publicProfileId
            ? { ...p, author: { ...p.author, isFollowing: post.author.isFollowing } }
            : p,
        ),
      );
      setActionError(cause instanceof Error ? cause.message : "Could not update follow status.");
    }
  }

  async function handleBlock(post: SocialPostView) {
    const epoch = feedEpochRef.current;
    setActionError(null);
    const prevSnapshot = posts;
    setPosts((prev) => prev.filter((p) => p.author.publicProfileId !== post.author.publicProfileId));
    try {
      await interactPost(post.id, { action: "block" });
    } catch (cause) {
      if (feedEpochRef.current !== epoch) return;
      setPosts(prevSnapshot);
      setActionError(cause instanceof Error ? cause.message : "Could not block account.");
    }
  }

  async function handleReport(post: SocialPostView) {
    const epoch = feedEpochRef.current;
    setActionError(null);
    const prevSnapshot = posts;
    setPosts((prev) => prev.filter((p) => p.id !== post.id));
    try {
      await interactPost(post.id, { action: "report", reason: "community_report" });
    } catch (cause) {
      if (feedEpochRef.current !== epoch) return;
      setPosts(prevSnapshot);
      setActionError(cause instanceof Error ? cause.message : "Could not submit report.");
    }
  }

  async function handleWithdraw(post: SocialPostView) {
    const epoch = feedEpochRef.current;
    const removedIndex = posts.findIndex((p) => p.id === post.id);
    setActionError(null);
    setPosts((prev) => prev.filter((p) => p.id !== post.id));
    if (commentPost?.id === post.id) setCommentPost(null);
    if (adaptPost?.id === post.id) setAdaptPost(null);
    if (actionErrorAdaptPost?.id === post.id) setActionErrorAdaptPost(null);
    if (dmPost?.id === post.id) setDmPost(null);
    try {
      await withdrawSocialPost(post.id);
      if (feedEpochRef.current !== epoch) return;
    } catch (cause) {
      if (feedEpochRef.current !== epoch) return;
      setPosts((prev) => {
        if (prev.some((p) => p.id === post.id)) return prev;
        const next = [...prev];
        const insertAt = removedIndex >= 0 ? Math.min(removedIndex, next.length) : 0;
        next.splice(insertAt, 0, post);
        return next;
      });
      setActionError(cause instanceof Error && cause.message ? cause.message : "Could not withdraw post.");
    }
  }

  const circleChips = circles.length > 0
    ? circles.map((c) => ({ slug: c.slug, label: c.name }))
    : QUICK_CIRCLES;

  const isMember = Boolean(
    me?.adultVerified && me.socialOptedIn && me.hasProfile && me.profile && !minorLocked,
  );

  return (
    <MotionConfig reducedMotion="user">
      <main
        className="mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-12"
        style={{ paddingTop: "calc(var(--safe-top) + 20px)" }}
      >
        {isMember ? <h1 className="sr-only">JADOS Community</h1> : <PageTitle
          eyebrow="Just A Dash Of Sugar · Just A Dash Of Salt"
          title="JADOS Community"
        />}

        {meError && (
          <Notice
            tone="error"
            title={meError}
            action={{ label: "Retry", onClick: () => { setMeLoading(true); void fetchAccountSocial(currentAccountOrNull()); } }}
          />
        )}

        {accessError && (
          <Notice tone="error" title={accessError} />
        )}

        {leftNotice && (
          <div ref={leftNoticeRef} tabIndex={-1} className="outline-none">
            <Notice tone="info" title={leftNotice} onDismiss={() => setLeftNotice(null)} />
          </div>
        )}

        {meLoading && !me && (
          <div className="shell" role="status" aria-label="Loading JADOS Community">
            <div className="surface h-48 rounded-[24px] bg-fog" />
          </div>
        )}

        {!meLoading && minorLocked && (
          <CardFrame
            as="section"
            size="md"
            title="18+ Community"
            meta="Private planning stays active"
          >
            <p className="m-0 pt-2 text-body-md text-graphite">
              Private planning stays active — JADOS Community requires 18+.
            </p>
          </CardFrame>
        )}

        {!meLoading && !minorLocked && !isMember && (
          <CardFrame
            as="section"
            size="md"
            title="Join JADOS Community"
          >
            <p className="m-0 mt-1 text-caption text-muted">
              18+ only · Food, Fitness &amp; Health · Swimwear OK · Zero Shaming (4.5+ JADOS Spectrum)
            </p>
            <form onSubmit={(e) => { void handleOptInSubmit(e); }} className="mt-3 flex flex-col gap-3">
              {optInError && <Notice tone="error" title={optInError} />}
              <p className="m-0 text-caption text-graphite">
                Every post, comment, and DM stays inside food, fitness, and health on a supportive
                4.5+ JADOS Spectrum. Meal Companion remains private whether you join or not.
              </p>

              <Field
                id="social-dob"
                label="Date of birth (18+ check)"
                type="date"
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
              />

              <div className="grid grid-cols-2 gap-3">
                <Field
                  id="social-handle"
                  label="Handle"
                  value={handle}
                  onChange={(e) => setHandle(e.target.value)}
                  placeholder="dash_chef"
                />
                <Field
                  id="social-display-name"
                  label="Display name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Alex"
                />
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-caption text-muted">Choose your JADOS Tribe</span>
                <div role="group" aria-label="Opt-in Tribe" className="pill-in flex gap-1.5 rounded-full p-1">
                  <Chip selected={tribe === "sweet"} onClick={() => setTribe("sweet")}>
                    Just A Dash Of Sugar
                  </Chip>
                  <Chip selected={tribe === "salty"} onClick={() => setTribe("salty")}>
                    Just A Dash Of Salt
                  </Chip>
                </div>
              </div>

              <Field
                id="social-city"
                label="City (optional)"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Los Angeles"
              />

              <Button
                type="submit"
                variant="primary"
                block
                disabled={optInBusy}
                status={optInBusy ? "pending" : "idle"}
              >
                Join JADOS Community
              </Button>
            </form>
          </CardFrame>
        )}

        {!meLoading && !isMember && me?.socialOptedIn && (
          <CardFrame
            as="section"
            size="md"
            title="Community membership"
            meta="Your account is still opted in"
          >
            <div className="mt-3">
              <LeaveCommunityControl onLeft={handleCommunityLeft} />
            </div>
          </CardFrame>
        )}

        {isMember && me && (
          <>
            <CommunityTop
              posts={visiblePosts} me={me.profile} saved={savedOnly}
              messages={() => { setDmPost(null); setDmRecipient(null); setDmOpen(true); }}
              create={() => setComposerOpen(true)}
              profile={() => { setShowProfile((prev) => !prev); window.scrollTo({ top: 0 }); }}
              discover={() => document.getElementById("feed-filters")?.scrollIntoView({ block: "start" })}
              following={() => { if (tab !== "following") { resetFeedState(); setTab("following"); } }}
              showSaved={() => { setSavedOnly((prev) => !prev); window.scrollTo({ top: 0 }); }}
            />
            {savedOnly && <Button variant="secondary" onClick={() => setSavedOnly(false)}>Saved in this feed · Show all</Button>}
            {showProfile && (
              <ProfilePanel
                key={sessionEpoch}
                me={me}
                circles={circles}
                onSaved={(updated) => {
                  if (sessionEpochRef.current !== sessionEpoch) return;
                  applySocialMe(updated);
                }}
                onCircleToggled={(circleId, joined) => {
                  setCircles((prev) =>
                    prev.map((c) => (c.id === circleId ? { ...c, joined } : c)),
                  );
                }}
                onLeft={handleCommunityLeft}
                onClose={() => setShowProfile(false)}
              />
            )}

            {actionError && (
              <Notice
                tone="error"
                title={actionError}
                action={
                  actionErrorAdaptPost
                    ? {
                        label: "Adapt for me",
                        onClick: () => {
                          const target = actionErrorAdaptPost;
                          setActionError(null);
                          setActionErrorAdaptPost(null);
                          setAdaptPost(target);
                        },
                      }
                    : undefined
                }
                onDismiss={() => {
                  setActionError(null);
                  setActionErrorAdaptPost(null);
                }}
              />
            )}

            {feedError && (
              <Notice
                tone="error"
                title={feedError}
                action={{
                  label: "Try again",
                  onClick: () => {
                    if (feedErrorKind === "more" && nextCursor) {
                      void handleLoadMore();
                    } else {
                      setSettledFeedKey(null);
                      void fetchFeed();
                    }
                  },
                }}
              />
            )}

            <CommunityFeed
              posts={visiblePosts}
              afterFirst={<>
                {visiblePosts.length > 0 && <Discover posts={visiblePosts} />}
                <div className="flex flex-col gap-2" id="feed-filters">
                  {me.profile && <Tag tone={me.profile.tribe === "sweet" ? "yellow" : "olive"}>
                    {me.profile.tribe === "sweet" ? "Sugar" : "Salt"}
                  </Tag>}
                  <div role="group" aria-label="Feed filter" className="pill-in flex gap-1 rounded-full p-1">
                    {([
                      { id: "for_you", label: "For You" },
                      { id: "sweet", label: "Sweet (Sugar)" },
                      { id: "salty", label: "Salty (Salt)" },
                      { id: "following", label: "Following" },
                    ] as const).map((item) => (
                      <Chip
                        key={item.id}
                        selected={tab === item.id}
                        onClick={() => {
                          if (item.id !== tab) {
                            resetFeedState();
                            setTab(item.id);
                          }
                        }}
                      >
                        {item.label}
                      </Chip>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Circles">
                    {circleChips.map((circle) => (
                      <Chip
                        key={circle.slug}
                        selected={activeCircle === circle.slug}
                        onClick={() => {
                          resetFeedState();
                          setActiveCircle((prev) => (prev === circle.slug ? null : circle.slug));
                        }}
                      >
                        {circle.label}
                      </Chip>
                    ))}
                  </div>

                  <SearchField
                    id="community-search"
                    label="Search city or tag"
                    value={searchQuery}
                    onValueChange={(value) => {
                      resetFeedState();
                      setSearchQuery(value);
                    }}
                    placeholder='Search city or tag (e.g. "LA", "under $8")'
                  />
                </div>
              </>}
              loading={feedLoading}
              viewerProfileId={me.profile?.publicProfileId ?? null}
              onLike={(post) => { void handleLike(post); }}
              onSaveRecipe={(post) => { void handleSaveRecipe(post); }}
              onAdaptRecipe={(post) => {
                setActionError(null);
                setActionErrorAdaptPost(null);
                setAdaptPost(post);
              }}
              onOpenComments={(post) => setCommentPost(post)}
              onShareDm={(post) => {
                setDmPost(post);
                setDmRecipient(post.author);
                setDmOpen(true);
              }}
              onToggleFollow={(post) => { void handleFollow(post); }}
              onBlock={(post) => { void handleBlock(post); }}
              onReport={(post) => { void handleReport(post); }}
              onWithdraw={(post) => { void handleWithdraw(post); }}
              onTagClick={(clickedTag) => {
                resetFeedState();
                setSearchQuery(clickedTag);
              }}
              onCreatePost={() => setComposerOpen(true)}
            />

            {nextCursor && !feedLoading && (
              <div className="flex justify-center pt-1">
                <Button
                  variant="secondary"
                  size="md"
                  disabled={loadingMore}
                  status={loadingMore ? "pending" : "idle"}
                  onClick={() => { void handleLoadMore(); }}
                >
                  Load more
                </Button>
              </div>
            )}
          </>
        )}

        {isMember && (
          <AnimatePresence>
            {composerOpen && (
              <PostComposerSheet
                defaultTribe={me?.profile?.tribe ?? "sweet"}
                defaultCity={me?.profile?.city ?? ""}
                onClose={() => setComposerOpen(false)}
                onPublished={(created) => {
                  setPosts((prev) => [created, ...prev]);
                }}
              />
            )}
            {commentPost && (
              <CommentsSheet
                post={commentPost}
                onClose={() => setCommentPost(null)}
                onCommentAdded={(postId) => {
                  setPosts((prev) =>
                    prev.map((p) => (p.id === postId ? { ...p, commentCount: p.commentCount + 1 } : p)),
                  );
                }}
              />
            )}
            {adaptPost && (
              <AdaptRecipeSheet
                key={adaptPost.id}
                post={adaptPost}
                onClose={() => setAdaptPost(null)}
                onSaved={(postId) => {
                  setPosts((prev) =>
                    prev.map((p) =>
                      p.id === postId && !p.viewerSaved
                        ? { ...p, viewerSaved: true, saveCount: p.saveCount + 1 }
                        : p,
                    ),
                  );
                }}
              />
            )}
            {dmOpen && (
              <MessagesSheet
                initialSharedPost={dmPost}
                initialRecipient={dmRecipient}
                onClose={() => {
                  setDmOpen(false);
                  setDmPost(null);
                  setDmRecipient(null);
                }}
              />
            )}
          </AnimatePresence>
        )}
      </main>
    </MotionConfig>
  );
}
