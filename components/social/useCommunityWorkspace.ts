"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReportTarget } from "@/components/social/ReportSheet";
import { readStashedTribePreference } from "@/components/social/tribe-preference";
import { useCommunityFeedActions } from "@/components/social/useCommunityFeedActions";
import {
  getCircles,
  getSocialFeed,
  getSocialMe,
  isAdultRequiredError,
  isSocialRevocationError,
  onSocialRevocation,
  SocialApiError,
  type FeedTab,
  type SocialMeResponse,
} from "@/components/social/social-client";
import {
  currentAccountOrNull,
  onAccountGone,
  onAccountReady,
  type AccountHandle,
} from "@/lib/device/account";
import type { SocialCircle, SocialPostView, SocialProfilePublic, Tribe } from "@/lib/social/types";

export type CommunitySection = "feed" | "discover" | "clubs";

function feedQueryParams(tab: FeedTab, activeCircle: string | null, rawSearch: string) {
  const trimmed = rawSearch.trim();
  let circle = activeCircle ?? undefined;
  let city: string | undefined;
  let tag: string | undefined;
  if (trimmed) {
    if (trimmed.startsWith("#")) tag = trimmed.slice(1).toLowerCase();
    else if (/^under\s*\$?8/i.test(trimmed)) circle = circle ?? "under-8-meals";
    else if (trimmed.includes("-")) tag = trimmed.toLowerCase();
    else city = trimmed;
  }
  return { filter: tab, circle, city, tag };
}

export function useCommunityWorkspace() {
  const [me, setMe] = useState<SocialMeResponse | null>(null);
  const [meLoading, setMeLoading] = useState(true);
  const [meError, setMeError] = useState<string | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [leftNotice, setLeftNotice] = useState<string | null>(null);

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

  const [section, setSection] = useState<CommunitySection>("feed");
  const [tab, setTab] = useState<FeedTab>("for_you");
  const [activeCircle, setActiveCircle] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [tribe, setTribe] = useState<Tribe>("sweet");
  const [minorLocked, setMinorLocked] = useState(false);

  const [savedOnly, setSavedOnly] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [optInOpen, setOptInOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [commentPost, setCommentPost] = useState<SocialPostView | null>(null);
  const [adaptPost, setAdaptPost] = useState<SocialPostView | null>(null);
  const [dmOpen, setDmOpen] = useState(false);
  const [dmPost, setDmPost] = useState<SocialPostView | null>(null);
  const [dmRecipient, setDmRecipient] = useState<SocialProfilePublic | null>(null);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);

  const canLoadFeed = Boolean(me?.adultVerified && me.socialOptedIn && me.hasProfile);
  const currentFeedKey = `${tab}:${activeCircle ?? ""}:${searchQuery.trim()}`;
  const feedLoading = canLoadFeed && settledFeedKey !== currentFeedKey;
  const visiblePosts = savedOnly ? posts.filter((post) => post.viewerSaved) : posts;
  const isMember = Boolean(
    me?.adultVerified && me.socialOptedIn && me.hasProfile && me.profile && !minorLocked,
  );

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
    setSection("feed");
    setShowProfile(false);
    setOptInOpen(false);
    setSavedOnly(false);
    setComposerOpen(false);
    setCommentPost(null);
    setAdaptPost(null);
    setDmOpen(false);
    setDmPost(null);
    setDmRecipient(null);
    setReportTarget(null);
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
    if (isAdultRequiredError(error)) setMinorLocked(true);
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
            consents: { weight_milestone: false, avg_meal_cost: false, active_streak: false },
            badges: [],
          }
        : null,
    );
    setMeError(null);
    setAccessError(null);
    setLeftNotice("You left the community. Nothing was deleted — you can come back any time.");
    setMeLoading(false);
  }, [clearSocialState]);

  const applySocialMe = useCallback((data: SocialMeResponse) => {
    const active = Boolean(data.adultVerified && data.socialOptedIn && data.hasProfile && data.profile);
    if (!active) clearSocialState();
    else {
      setMinorLocked(false);
      setLeftNotice(null);
    }
    setAccessError(null);
    setMe(data);
    setMeError(null);
    if (data.profile) setTribe(data.profile.tribe);
    else if (data.tribe) setTribe(data.tribe);
    else {
      const stashed = readStashedTribePreference();
      if (stashed) setTribe(stashed);
    }
    if (active) {
      const epoch = sessionEpochRef.current;
      void getCircles()
        .then((res) => { if (sessionEpochRef.current === epoch) setCircles(res.circles); })
        .catch(() => {});
    }
  }, [clearSocialState]);

  const fetchAccountSocial = useCallback(async (account: AccountHandle | null) => {
    if (!account) {
      setMeLoading(false);
      return;
    }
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
    const unrevoke = onSocialRevocation((error) => { if (live) handleSocialRevocation(error); });
    const loadFor = (account: AccountHandle | null) => {
      if (!account) return;
      const epoch = sessionEpochRef.current;
      const current = () => live && sessionEpochRef.current === epoch;
      void getSocialMe()
        .then((data) => { if (current()) applySocialMe(data); })
        .catch((cause) => {
          if (current() && !isSocialRevocationError(cause)) {
            setMeError(cause instanceof Error ? cause.message : "Could not load JADOS Community.");
          }
        })
        .finally(() => { if (live) setMeLoading(false); });
    };
    const existing = currentAccountOrNull();
    if (existing) loadFor(existing);
    const unready = onAccountReady((h) => { loadFor(h); });
    const ungone = onAccountGone(() => {
      clearSocialState();
      setMe(null);
      setMinorLocked(false);
      setAccessError(null);
      setLeftNotice(null);
      setMeError(null);
    });
    return () => { live = false; unrevoke(); unready(); ungone(); };
  }, [applySocialMe, clearSocialState, handleSocialRevocation]);

  const getSessionEpoch = useCallback(() => sessionEpochRef.current, []);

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
      if (feedEpochRef.current === epoch) setSettledFeedKey(key);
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
      .finally(() => { if (live && feedEpochRef.current === epoch) setSettledFeedKey(key); });
    return () => { live = false; };
  }, [canLoadFeed, tab, activeCircle, searchQuery]);

  async function handleLoadMore() {
    if (!canLoadFeed || !nextCursor || loadingMore || feedLoading) return;
    const epoch = feedEpochRef.current;
    setLoadingMore(true);
    setFeedError(null);
    try {
      const res = await getSocialFeed({ ...feedQueryParams(tab, activeCircle, searchQuery), cursor: nextCursor });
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
      if (feedEpochRef.current === epoch) setLoadingMore(false);
    }
  }

  const actions = useCommunityFeedActions({
    posts, setPosts, feedEpochRef, setActionError, setActionErrorAdaptPost,
    commentPost, setCommentPost, adaptPost, setAdaptPost,
    actionErrorAdaptPost, dmPost, setDmPost,
  });

  return {
    me, meLoading, setMeLoading, meError, accessError, setAccessError,
    leftNotice, setLeftNotice,
    posts, setPosts, visiblePosts, nextCursor, loadingMore, feedLoading,
    feedError, feedErrorKind, setSettledFeedKey,
    actionError, setActionError, actionErrorAdaptPost, setActionErrorAdaptPost,
    circles, setCircles, sessionEpoch, getSessionEpoch,
    section, setSection, tab, setTab, activeCircle, setActiveCircle,
    searchQuery, setSearchQuery, tribe, setTribe, minorLocked, setMinorLocked,
    savedOnly, setSavedOnly, showProfile, setShowProfile, optInOpen, setOptInOpen,
    composerOpen, setComposerOpen, commentPost, setCommentPost,
    adaptPost, setAdaptPost, dmOpen, setDmOpen, dmPost, setDmPost,
    dmRecipient, setDmRecipient, reportTarget, setReportTarget,
    isMember, applySocialMe, fetchAccountSocial, handleCommunityLeft,
    resetFeedState, fetchFeed, handleLoadMore,
    ...actions,
  };
}
