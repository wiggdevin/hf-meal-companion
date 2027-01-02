"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, MotionConfig } from "motion/react";
import CommunityTop from "@/components/jados/CommunityTop";
import Discover from "@/components/jados/Discover";
import { Kit, Runner } from "@/components/jados/Kit";
import ClubPage from "@/components/social/ClubPage";
import ClubsPanel from "@/components/social/ClubsPanel";
import CommentsSheet from "@/components/social/CommentsSheet";
import { OPT_IN_RULES_LINE } from "@/components/social/CommunityOptInCard";
import type { CommunitySegment } from "@/components/social/CommunitySegments";
import MessagesSheet from "@/components/social/MessagesSheet";
import PersonHeader from "@/components/social/PersonHeader";
import PostComposerSheet from "@/components/social/PostComposerSheet";
import PostMediaCard from "@/components/social/PostMediaCard";
import PrivateLearningView from "@/components/social/PrivateLearningView";
import ProfilePanel, { LeaveCommunityControl } from "@/components/social/ProfilePanel";
import ReportSheet, { type ReportTarget } from "@/components/social/ReportSheet";
import { actOnPerson, getCircles, getSocialFeed, getSocialMe, interactPost, isAdultRequiredError, isSocialRevocationError, onSocialRevocation,
  socialErrMsg, SocialApiError, withdrawSocialPost, type FeedTab, type PostList,
  type SocialMeResponse, unblockPerson } from "@/components/social/social-client";
import { readStashedTribePreference } from "@/components/social/tribe-preference";
import Button, { buttonClasses } from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import EmptyState from "@/components/ui/EmptyState";
import Notice from "@/components/ui/Notice";
import PageTitle from "@/components/ui/PageTitle";
import SearchField from "@/components/ui/SearchField";
import Tag from "@/components/ui/Tag";
import { lazySheet, useIdlePreload } from "@/components/ui/lazy-sheet";
import { currentAccountOrNull, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { clubIn, takeHeldClub } from "@/lib/social/held-club";
import { DISCOVER_ALL, discoverParams, isSearch, type DiscoverQuery } from "@/lib/social/discover";
import type { ClubMember, SocialCircle, SocialClubView, SocialPostView, SocialProfilePublic, Tribe } from "@/lib/social/types";

type SocialSheets = typeof import("@/components/social/sheets");
const fromSocialSheet = <K extends keyof SocialSheets>(name: K) =>
  () => import("@/components/social/sheets").then((all) => ({ default: all[name] }));
const OptInSheet = lazySheet(fromSocialSheet("OptInSheet"), "Join JADOS Community");
const AdaptRecipeSheet = lazySheet(fromSocialSheet("AdaptRecipeSheet"), "Adapt for me");
const FindPeopleSheet = lazySheet(fromSocialSheet("FindPeopleSheet"), "Find people");
const LAZY_SHEETS = [OptInSheet, AdaptRecipeSheet, FindPeopleSheet];
const EMPTY_CONSENTS = { weight_milestone: false, avg_meal_cost: false, active_streak: false };
const QUICK_CIRCLES = [
  { slug: "la-lunches", label: "Healthy Lunches in LA" }, { slug: "under-8-meals", label: "Under $8 Meals" },
  { slug: "fitness-routines", label: "Fitness Routines" }, { slug: "high-protein-recipes", label: "High-Protein Recipes" },
] as const;
const FEED_TABS = [
  { id: "for_you", label: "For You" }, { id: "sweet", label: "Sweet (Sugar)" },
  { id: "salty", label: "Salty (Salt)" }, { id: "following", label: "Following" },
] as const;
const SAMPLES = [
  { id: "sample-bowl", title: "Salmon rice bowl", meta: "$7.40 · 42 g protein", image: "/meal-art/salmon.webp" },
  { id: "sample-run", title: "Hill intervals · 30 min", meta: "Eastside Run Club" },
  { id: "sample-oats", title: "Overnight berry oats", meta: "$3.20 · Sugar tribe", image: "/meal-art/oats-porridge.webp" },
] as const;
const LISTS: readonly { id: PostList; label: string; empty: string }[] = [
  { id: "saved", label: "Saved", empty: "Save a recipe from a post, and the post is kept here." },
  { id: "liked", label: "Liked", empty: "Posts you like are kept here." },
  { id: "hidden", label: "Hidden", empty: "Posts you hide are kept here, so you can show them again." },
];
type SheetState =
  | null
  | { kind: "optIn" | "people" }
  /** With a post, the sheet changes that post. `run` tells the sheet of a published post, which may still be on its way out, from the next one. */
  | { kind: "composer"; post?: SocialPostView; run?: number }
  | { kind: "comments" | "adapt"; post: SocialPostView }
  | { kind: "dm"; post: SocialPostView | null; recipient: SocialProfilePublic | null }
  | { kind: "report"; target: ReportTarget };
type AccountState = {
  me: SocialMeResponse | null; loading: boolean; error: string | null;
  accessError: string | null; leftNotice: string | null; minorLocked: boolean;
};
const INIT_ACCT: AccountState = { me: null, loading: true, error: null, accessError: null, leftNotice: null, minorLocked: false };
type FeedState = {
  posts: SocialPostView[]; nextCursor: string | null; loadingMore: boolean;
  /** Whose posts these are, when they are of one person. */
  person: SocialProfilePublic | null;
  /** The club that these posts are from, and who is in it. Its members only get both. */
  club: SocialClubView | null; members: ClubMember[];
  settledKey: string | null; error: string | null; errorKind: "initial" | "more";
  /** The count of ranking changes when this chain of pages began. */
  shift: number;
};
const INIT_FEED: FeedState = {
  posts: [], person: null, club: null, members: [], nextCursor: null, loadingMore: false, settledKey: null, error: null, errorKind: "initial", shift: 0,
};
type FilterState = {
  section: "feed" | "discover" | "clubs"; tab: FeedTab; circle: string | null; search: string;
  /** One of the member's own lists, the handle of one person or the slug of one club, in place of the feed. */
  list: PostList | null; person: string | null; club: string | null;
  /** What Discover asks for, and whether its posts are open as cards in place of the feed. */
  discover: DiscoverQuery; found: boolean;
};
const INIT_FILTER: FilterState = {
  section: "feed", tab: "for_you", circle: null, search: "", list: null, person: null, club: null, discover: DISCOVER_ALL, found: false,
};
const isFound = (f: FilterState) => f.section === "discover" || f.found;
function feedParams(f: FilterState) {
  if (f.list) return { list: f.list };
  if (f.person) return { author: f.person };
  if (f.club) return { club: f.club };
  if (isFound(f)) return discoverParams(f.discover);
  // Following hides the circle chips and the search box, so a choice made on another tab must not narrow it.
  if (f.tab === "following") return { filter: f.tab };
  const t = f.search.trim(), isTag = t.startsWith("#") || t.includes("-"), isUnder8 = /^under\s*\$?8/i.test(t);
  return {
    filter: f.tab, circle: f.circle ?? undefined, maxCostCents: isUnder8 ? 800 : undefined,
    city: t && !isTag && !isUnder8 ? t : undefined,
    tag: t && !isUnder8 && isTag ? (t.startsWith("#") ? t.slice(1) : t).toLowerCase() : undefined,
  };
}
/** Two filters with the same request show the same feed. */
const feedKeyOf = (f: FilterState) => JSON.stringify(feedParams(f));
/** What the keyboard goes to when a view opens: the head of a person or a club, else the view itself. */
const VIEWS = ["community-person", "community-club", "community-clubs", "community-feed"];
const FOR_YOU_KEY = feedKeyOf(INIT_FILTER);

/** Says when the address names another club than the one that is open: a link, the way back, or the tab bar. */
function ClubLink({ open, onChange }: { open: string | null; onChange: (club: string | null) => void }): null {
  const linked = useSearchParams()?.get("club") ?? null;
  useEffect(() => {
    const club = clubIn(window.location.search);
    if (club !== open) onChange(club);
  }, [linked]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the address changes
  return null;
}

function GateHero({ onJoin }: { onJoin: () => void }) {
  return (
    <section className="community-gate" aria-labelledby="community-gate-heading" data-testid="community-gate-hero">
      <h2 id="community-gate-heading" className="sr-only">Join JADOS Community</h2>
      <Kit screen="community">
        <div className="media-card community-gate-hero">
          <div className="media-card-bg" aria-hidden="true"><Runner /></div>
          <span className="media-card-layer community-gate-overline">JADOS / COMMUNITY · 18+</span>
          <div className="media-card-layer community-gate-copy">
            <h3 className="community-gate-title">Cook, train and share with your circle.</h3>
            <p className="community-gate-note">Opt in to post and follow. Private planning stays private.</p>
            <button type="button" className="community-gate-cta min-h-11" onClick={onJoin}>Join the community</button>
          </div>
        </div>
      </Kit>
      <p className="community-gate-rules">{OPT_IN_RULES_LINE}</p>
      <div className="community-sample-rail" aria-hidden="true" data-testid="community-sample-rail">
        {SAMPLES.map((item) => (
          <div key={item.id} className="community-sample-card">
            {"image" in item ? (
              // eslint-disable-next-line @next/next/no-img-element -- local static sample art
              <img src={item.image} alt="" className="community-sample-card-bg" />
            ) : (
              <div className="community-sample-card-bg"><Kit screen="community"><Runner /></Kit></div>
            )}
            <span className="community-sample-badge">Sample</span>
            <div className="community-sample-meta"><strong>{item.title}</strong><span>{item.meta}</span></div>
          </div>
        ))}
      </div>
    </section>
  );
}

export default function CommunityWorkspace() {
  const [acct, setAcct] = useState<AccountState>(INIT_ACCT);
  const [tribe, setTribe] = useState<Tribe>("sweet");
  const [circles, setCircles] = useState<SocialCircle[]>([]);
  const [feed, setFeed] = useState<FeedState>(INIT_FEED);
  const [actionErr, setActionErr] = useState<{ msg: string; adaptPost?: SocialPostView } | null>(null);
  const [filter, setFilter] = useState<FilterState>(INIT_FILTER);
  /** What was just done, with a way back. */
  const [done, setDone] = useState<{ msg: string; undo?: () => void } | null>(null);
  const doneRef = useRef<HTMLDivElement>(null);
  const [blockChanges, setBlockChanges] = useState(0);
  const [blocked, setBlocked] = useState<SocialProfilePublic[]>([]);
  const [showProfile, setShowProfile] = useState(false);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const [activePostId, setActivePostId] = useState<string | null>(null);

  const epochRef = useRef(0);
  const feedEpochRef = useRef(0);
  const savingRef = useRef(new Set<string>());
  const publishedRef = useRef(0);
  // An unlike, block, unfollow or withdrawal changes the ranking that the cursor's offset counts.
  const shiftRef = useRef(0);
  /** Counts what the viewer did in the club that is open. */
  const clubEditsRef = useRef(0);
  const mountedRef = useRef(true);
  const leftNoticeRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef(new Map<string, HTMLElement>());

  useIdlePreload(LAZY_SHEETS);
  useEffect(() => { if (acct.leftNotice) leftNoticeRef.current?.focus(); }, [acct.leftNotice]);

  const { me } = acct;
  const canLoadFeed = Boolean(me?.adultVerified && me.socialOptedIn && me.hasProfile);
  const feedKey = feedKeyOf(filter);
  const feedLoading = canLoadFeed && feed.settledKey !== feedKey;
  const visiblePosts = useMemo(() => blocked.length ? feed.posts.filter((p) =>
    !blocked.some((b) => b.publicProfileId === p.author.publicProfileId)) : feed.posts, [feed.posts, blocked]);
  const clubMembers = feed.members.filter((m) => !blocked.some((b) => b.publicProfileId === m.publicProfileId));
  const isMember = Boolean(canLoadFeed && me?.profile && !acct.minorLocked);
  const currentPostId = visiblePosts.some((p) => p.id === activePostId) ? activePostId : (visiblePosts[0]?.id ?? null);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || visiblePosts.length === 0) return;
    const io = new IntersectionObserver((entries) => {
      let bestId: string | null = null;
      let bestRatio = 0;
      for (const e of entries) {
        const id = (e.target as HTMLElement).dataset.postId;
        if (id && e.isIntersecting && e.intersectionRatio >= bestRatio) { bestId = id; bestRatio = e.intersectionRatio; }
      }
      if (bestId) setActivePostId(bestId);
    }, { threshold: [0.55, 0.75] });
    for (const el of cardRefs.current.values()) io.observe(el);
    return () => io.disconnect();
  }, [visiblePosts]);

  const clearSocial = useCallback(() => {
    setSessionEpoch(++epochRef.current);
    feedEpochRef.current += 1;
    setFeed(INIT_FEED); setActionErr(null); setDone(null); setCircles([]); setBlocked([]);
    setFilter((p) => ({ ...p, section: "feed", list: null, person: null, discover: DISCOVER_ALL, found: false }));
    setShowProfile(false); setSheet(null);
  }, []);

  const handleRevoke = useCallback((error: SocialApiError) => {
    clearSocial();
    const isAdult = isAdultRequiredError(error);
    setAcct((p) => ({
      me: p.me && {
        ...p.me,
        adultVerified: isAdult ? false : p.me.adultVerified,
        socialOptedIn: error.code === "social_opt_in_required" ? false : p.me.socialOptedIn,
        hasProfile: false, profile: null, avatarUrl: null, badges: [],
      },
      loading: false, error: null, accessError: error.message, leftNotice: p.leftNotice,
      minorLocked: isAdult ? true : p.minorLocked,
    }));
  }, [clearSocial]);

  const handleLeft = useCallback(() => {
    clearSocial();
    setFilter((p) => ({ ...p, club: null }));
    window.history.replaceState(null, "", window.location.pathname);
    setAcct((p) => ({
      ...p,
      me: p.me && {
        ...p.me, socialOptedIn: false, hasProfile: false, profile: null, avatarUrl: null, consents: EMPTY_CONSENTS, badges: [],
      },
      loading: false, error: null, accessError: null,
      leftNotice: "You left the community. Nothing was deleted — you can come back any time.",
    }));
  }, [clearSocial]);

  const applyMe = useCallback((data: SocialMeResponse) => {
    const active = Boolean(data.adultVerified && data.socialOptedIn && data.hasProfile && data.profile);
    if (!active) clearSocial();
    setAcct((p) => ({
      me: data, loading: false, error: null, accessError: null,
      leftNotice: active ? null : p.leftNotice, minorLocked: active ? false : p.minorLocked,
    }));
    const nextTribe = data.profile?.tribe ?? data.tribe ?? readStashedTribePreference();
    if (nextTribe) setTribe(nextTribe);
    if (active) {
      const epoch = epochRef.current;
      void getCircles().then((r) => { if (epochRef.current === epoch) setCircles(r.circles); }).catch(() => {});
    }
  }, [clearSocial]);

  const fetchAccount = useCallback(async (account: AccountHandle | null, isLive: () => boolean = () => true) => {
    if (!account) { if (isLive()) setAcct((p) => ({ ...p, loading: false })); return; }
    const epoch = epochRef.current;
    try {
      const data = await getSocialMe();
      // The link that brought a new person here, from before they set up their account. As an address it also outlives a reload.
      const held = isLive() ? takeHeldClub(account) : null;
      if (held && !clubIn(window.location.search)) {
        window.history.replaceState(null, "", `${window.location.pathname}?club=${held}`);
        setFilter((p) => ({ ...p, section: "feed", club: held }));
      }
      if (isLive() && epochRef.current === epoch) applyMe(data);
    } catch (c) {
      if (isLive() && epochRef.current === epoch && !isSocialRevocationError(c)) {
        setAcct((p) => ({ ...p, loading: false, error: socialErrMsg(c, "Could not load JADOS Community.") }));
      }
    } finally { if (isLive()) setAcct((p) => ({ ...p, loading: false })); }
  }, [applyMe]);

  useEffect(() => {
    mountedRef.current = true;
    let live = true;
    const isLive = () => live;
    const unrevoke = onSocialRevocation((e) => { if (live) handleRevoke(e); });
    const existing = currentAccountOrNull();
    if (existing) void fetchAccount(existing, isLive);
    const unready = onAccountReady((h) => { void fetchAccount(h, isLive); });
    const ungone = onAccountGone(() => { clearSocial(); setAcct({ ...INIT_ACCT, loading: false }); });
    return () => { live = false; mountedRef.current = false; unrevoke(); unready(); ungone(); };
  }, [clearSocial, fetchAccount, handleRevoke]);

  const fetchFeed = useCallback(async (cursor?: string, isLive = () => mountedRef.current) => {
    if (!canLoadFeed || (cursor && (feed.loadingMore || feedLoading))) return;
    const epoch = cursor ? feedEpochRef.current : ++feedEpochRef.current;
    if (cursor) setFeed((p) => ({ ...p, loadingMore: true, error: null }));
    const shift = shiftRef.current;
    let edits = clubEditsRef.current;
    try {
      // After a change in the ranking the old offset skips posts, so the pages are read again from the first
      // until one holds a post that is not here yet.
      const again = Boolean(cursor) && shift !== feed.shift;
      const get = (from?: string | null) => getSocialFeed({ ...feedParams(filter), ...(from ? { cursor: from } : {}) });
      let res = await get(again ? null : cursor);
      while (again && res.nextCursor && res.items.every((x) => feed.posts.some((y) => y.id === x.id))) {
        if (!isLive() || feedEpochRef.current !== epoch) return;
        res = await get(res.nextCursor);
      }
      // What was done in the club in the meantime is newer than this answer.
      while (!cursor && filter.club && clubEditsRef.current !== edits) {
        if (!isLive() || feedEpochRef.current !== epoch) return;
        edits = clubEditsRef.current; res = await get();
      }
      if (!isLive() || feedEpochRef.current !== epoch) return;
      setFeed((p) => ({
        posts: cursor ? [...p.posts, ...res.items.filter((x) => !p.posts.some((y) => y.id === x.id))] : res.items,
        person: cursor ? p.person : res.person ?? null, club: cursor ? p.club : res.club ?? null,
        members: cursor ? p.members : res.members ?? [], nextCursor: res.nextCursor ?? null, loadingMore: false,
        settledKey: cursor ? p.settledKey : feedKey, error: null, errorKind: "initial",
        shift: cursor && !again ? p.shift : shift,
      }));
    } catch (c) {
      if (!isLive() || feedEpochRef.current !== epoch) return;
      setFeed((p) => ({
        ...p, loadingMore: false, settledKey: cursor ? p.settledKey : feedKey,
        errorKind: cursor ? "more" : "initial",
        error: socialErrMsg(c, cursor ? "Could not load more posts." : "Could not load feed."),
      }));
    }
  }, [canLoadFeed, feed.loadingMore, feed.posts, feed.shift, feedLoading, filter, feedKey]);

  useEffect(() => {
    if (!canLoadFeed) return;
    let live = true;
    void fetchFeed(undefined, () => live);
    return () => { live = false; };
  }, [canLoadFeed, feedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // An answer that arrives later acts on the view that is open then, not on the one that was open when it was asked for.
  const latest = useRef({ fetchFeed, posts: feed.posts, filter, club: feed.club });
  useEffect(() => { latest.current = { fetchFeed, posts: feed.posts, filter, club: feed.club }; }, [fetchFeed, feed.posts, filter, feed.club]);
  // The control that was pressed left with its card, so the keyboard goes to the message that holds Undo.
  useEffect(() => { if (done && document.activeElement === document.body) doneRef.current?.focus({ preventScroll: true }); }, [done]);

  const patchPosts = (fn: (prev: SocialPostView[]) => SocialPostView[]) => setFeed((p) => ({ ...p, posts: fn(p.posts) }));
  const patchPost = (id: string, patch: Partial<SocialPostView>) =>
    patchPosts((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)));

  async function runOpt(apply: () => void, req: () => Promise<unknown>, rollback: () => void, fb: string, adapt?: SocialPostView) {
    const session = epochRef.current, epoch = feedEpochRef.current;
    setActionErr(null); setDone(null); apply();
    try { await req(); return epochRef.current === session && feedEpochRef.current === epoch; } catch (c) {
      if (epochRef.current !== session) return false;
      // A feed loaded since then is already the server's answer, so only the message is still owed.
      if (feedEpochRef.current === epoch) rollback();
      const canAdapt = adapt && c instanceof SocialApiError && (c.code === "recipe_policy_blocked" || c.code === "recipe_unverified");
      setActionErr({ msg: c instanceof SocialApiError ? c.message : fb, adaptPost: canAdapt ? adapt : undefined });
      return false;
    }
  }

  /** A list, a person, a club or the posts of Discover stay open only when the change names them. */
  const updateFilter = (change: Partial<FilterState>) => {
    const patch = { list: null, person: null, club: null, found: false, ...change };
    // The address of an open club is its invite link.
    if (patch.club !== filter.club) window.history.replaceState(null, "", window.location.pathname + (patch.club ? `?club=${patch.club}` : ""));
    // The feed loads again only for a new key, so it is emptied only then.
    if (feedKeyOf({ ...filter, ...patch }) !== feedKey) {
      feedEpochRef.current += 1;
      setFeed(INIT_FEED);
      setActionErr(null); setDone(null);
    }
    setFilter((p) => ({ ...p, ...patch }));
  };

  const activeSeg: CommunitySegment | null =
    filter.section === "feed" && (filter.list || filter.person) ? null : filter.club ? "clubs"
      : isFound(filter) ? "discover" : filter.section !== "feed" ? filter.section : filter.tab === "following" ? "following" : "for_you";
  const selectSeg = (next: CommunitySegment) => {
    if (next === "clubs" || next === "discover") { updateFilter({ section: next }); return; }
    const tab = next === "following" ? "following" : "for_you";
    updateFilter({ section: "feed", tab });
  };

  // Following hides the search box, so a tag tapped there opens For You, where the filter can be seen and cleared.
  /** Counted when the answer is in, also a lost one: the server can have applied it. */
  const shifting = <T,>(sent: Promise<T>) => sent.finally(() => { shiftRef.current += 1; });

  const onTag = (tag: string) => updateFilter({ tab: filter.tab === "following" ? "for_you" : filter.tab, search: `#${tag}` });
  const onLike = (post: SocialPostView) => {
    const liked = !post.viewerLiked;
    void runOpt(
      () => patchPost(post.id, { viewerLiked: liked, likeCount: Math.max(0, post.likeCount + (liked ? 1 : -1)) }),
      () => (liked ? interactPost(post.id, { action: "like" }) : shifting(interactPost(post.id, { action: "unlike" }))),
      () => patchPost(post.id, { viewerLiked: post.viewerLiked, likeCount: post.likeCount }),
      "Could not update like.",
    );
  };
  const onSave = (post: SocialPostView) => {
    if (savingRef.current.has(post.id) || !post.recipePayload?.ingredients?.length) return;
    savingRef.current.add(post.id);
    void runOpt(
      // Saving again brings back a recipe that was removed from Recipes. After Adapt, it adds the meal as posted.
      () => patchPost(post.id, { viewerSaved: true, saveCount: post.saveCount + (post.viewerSaved ? 0 : 1) }),
      () => interactPost(post.id, { action: "save_recipe" }),
      () => patchPost(post.id, { viewerSaved: post.viewerSaved, saveCount: post.saveCount }),
      "Could not save recipe.", post,
    ).then((ok) => {
      if (ok) setDone({ msg: `Saved to your Recipes.${post.recipePayload?.steps?.length ? " The steps stay with the post, under Saved." : ""}` });
    }).finally(() => savingRef.current.delete(post.id));
  };
  const countReadRef = useRef(0);
  // "Following (N)" is read from the server again after each request, so no order of failures can leave it off.
  const thenCount = <T,>(sent: Promise<T>) => {
    const session = epochRef.current;
    return sent.finally(() => {
      if (epochRef.current !== session) return;
      const read = ++countReadRef.current;
      void getSocialMe().then(({ profile }) => {
        if (!profile || epochRef.current !== session || countReadRef.current !== read) return;
        const { followingCount } = profile;
        setAcct((p) => p.me?.profile ? { ...p, me: { ...p.me, profile: { ...p.me.profile, followingCount } } } : p);
      }).catch(() => {});
    });
  };
  const setFollowing = (id: string, isFollowing: boolean) => setFeed((f) => ({
    ...f,
    person: f.person?.publicProfileId === id && Boolean(f.person.isFollowing) !== isFollowing
      ? { ...f.person, isFollowing, followerCount: Math.max(0, f.person.followerCount + (isFollowing ? 1 : -1)) } : f.person,
    posts: f.posts.map((p) => (p.author.publicProfileId === id ? { ...p, author: { ...p.author, isFollowing } } : p)),
  }));
  const follow = (author: SocialProfilePublic, send: (action: "follow" | "unfollow") => Promise<unknown>) => {
    const next = !author.isFollowing;
    const set = (v: boolean) => setFollowing(author.publicProfileId, v), epoch = feedEpochRef.current;
    void runOpt(
      // A profile that was opened before the answer was read without the follow.
      () => set(next), () => thenCount(next ? send("follow") : shifting(send("unfollow"))).then(() => { if (feedEpochRef.current !== epoch) set(next); }),
      () => set(!next), "Could not update follow status.",
    );
  };
  const onFollow = (post: SocialPostView) => follow(post.author, (action) => interactPost(post.id, { action }));
  const unblocked = (id: string) => {
    shiftRef.current += 1;
    setBlockChanges((n) => n + 1); setDone(null);
    setBlocked((b) => b.filter((x) => x.publicProfileId !== id));
    // Their posts from before the block show again at once. Without one, the view is read again.
    if (latest.current.filter.club || !latest.current.posts.some((p) => p.author.publicProfileId === id)) void latest.current.fetchFeed();
  };
  /** The numbers of a club still hold someone who was just blocked. Its posts stay as they are, with the place the viewer is at. */
  const readClubAgain = async (club: string) => {
    const epoch = feedEpochRef.current, edits = clubEditsRef.current, res = await getSocialFeed({ club, limit: 1 }).catch(() => null);
    if (feedEpochRef.current !== epoch) return;
    if (clubEditsRef.current !== edits) { await readClubAgain(club); return; }
    if (res?.club) setFeed((f) => ({ ...f, club: res.club!, members: res.members ?? [] }));
    // The lists of counts close, because an open one can hold that person still.
    else if (!res) setFeed((f) => ({ ...f, club: f.club && { ...f.club, challenges: f.club.challenges.map((c) => (c.othersShown ? { ...c, othersShown: 0 } : c)) } }));
  };
  /** Counted as an edit too, so that an older answer still on its way does not replace this one. */
  const clubChanged = () => {
    // Another club can be open by the time that a change fails.
    const { club } = latest.current.filter;
    clubEditsRef.current += 1; if (club) void readClubAgain(club);
  };
  const block = (author: SocialProfilePublic, send: () => Promise<Record<string, unknown>>) => {
    const { publicProfileId, handle, isFollowing } = author, session = epochRef.current;
    let left = "";
    const undo = () => unblockPerson(publicProfileId).then(() => {
      if (epochRef.current !== session) return;
      unblocked(publicProfileId);
      setDone({ msg: `You unblocked @${handle}.${isFollowing ? " The block ended your follow. Follow them again if you want." : ""}${left ? ` You are still out of ${left}. Join again if you want.` : ""}` });
    });
    void runOpt(
      // The posts are hidden, not removed: a page that arrives later can hold more of them, and a failed block shows them again.
      () => setBlocked((b) => [...b, author]),
      () => thenCount(shifting(send()))
        .then((r) => { const names = Array.isArray(r.left) ? r.left : []; left = names.length > 2 ? `${names.length} clubs` : names.join(" and "); })
        .catch((c) => { setBlocked((b) => b.filter((x) => x !== author)); throw c; }),
      () => {}, "Could not block account.",
    ).then((ok) => {
      if (!ok) return;
      setFollowing(publicProfileId, false); setBlockChanges((n) => n + 1);
      if (filter.person) updateFilter({});
      // The club of a blocked person is closed to the viewer.
      const theirClub = filter.club && feed.club?.creatorHandle === handle ? feed.club : null;
      if (theirClub) updateFilter({ section: "clubs" });
      else clubChanged();
      setDone({ msg: `You blocked @${handle}${left ? ` and left ${left}` : ""}.`, undo: () => { void runOpt(() => {}, undo, () => {}, "Could not unblock account."); } });
    });
  };
  const onBlock = (post: SocialPostView) => block(post.author, () => interactPost(post.id, { action: "block" }));
  const focusPost = (id: string, center = false) => requestAnimationFrame(() => {
    const card = document.getElementById(`post-${id}`);
    if (center) card?.scrollIntoView({ block: "center" });
    card?.focus({ preventScroll: true });
  });
  const putBack = (post: SocialPostView, idx: number) => patchPosts((ps) => {
    if (ps.some((p) => p.id === post.id)) return ps;
    const n = [...ps]; n.splice(idx >= 0 ? Math.min(idx, n.length) : 0, 0, post); return n;
  });
  const onHide = (post: SocialPostView, hide: boolean) => {
    const idx = feed.posts.findIndex((p) => p.id === post.id);
    const send = (on: boolean) => on ? interactPost(post.id, { action: "not_interested" }) : shifting(interactPost(post.id, { action: "interested" }));
    const remove = () => patchPosts((ps) => ps.filter((p) => p.id !== post.id));
    void runOpt(remove, () => send(hide), () => putBack(post, idx), hide ? "Could not hide the post." : "Could not show the post again.")
      .then((ok) => ok && setDone({ msg: hide ? "Post hidden. You find it under Hidden." : "The post is back in the feed.", undo: () => {
        void runOpt(() => putBack(post, idx), () => send(!hide), remove, "Could not undo that.");
        focusPost(post.id);
      } }));
  };
  const onWithdraw = (post: SocialPostView) => {
    const idx = feed.posts.findIndex((p) => p.id === post.id);
    void runOpt(
      () => {
        patchPosts((ps) => ps.filter((p) => p.id !== post.id));
        if (sheet && "post" in sheet && sheet.post?.id === post.id) setSheet(null);
        if (actionErr?.adaptPost?.id === post.id) setActionErr(null);
      },
      () => shifting(withdrawSocialPost(post.id)),
      () => putBack(post, idx),
      "Could not withdraw post.",
    );
  };

  const closeSheet = () => setSheet(null);
  const scrollTop = () => window.scrollTo({ top: 0 });
  // The post cards are on the feed only, so Discover and Clubs go there first.
  const shownRef = useRef<string | null>(null);
  const showPost = (post: SocialPostView) => {
    shownRef.current = post.id;
    updateFilter({ section: "feed", list: filter.list, person: filter.person, club: filter.club, found: isFound(filter) });
    focusPost(post.id, true);
  };
  /** The control that was pressed is gone in the next view, so the keyboard goes to the top of that view. */
  const focusView = () => requestAnimationFrame(() =>
    VIEWS.map((id) => document.getElementById(id)).find(Boolean)?.focus({ preventScroll: true }));
  const openPerson = (person: string) => {
    setSheet(null); setShowProfile(false); updateFilter({ section: "feed", person }); scrollTop(); focusView();
  };
  const openClub = (club: string) => { updateFilter({ section: "feed", club }); scrollTop(); focusView(); };
  const allClubs = () => { updateFilter({ section: "clubs" }); scrollTop(); focusView(); };
  const report = (target: ReportTarget) => setSheet({ kind: "report", target });
  const allPosts = () => { updateFilter({}); focusView(); };
  const backToDiscover = () => {
    updateFilter({ section: "discover" });
    requestAnimationFrame(() => {
      const tile = document.getElementById(`found-${shownRef.current}`);
      if (tile) tile.focus(); else scrollTop();
    });
  };
  const nothingFound = feedKey === FOR_YOU_KEY ? "No posts yet." : feed.nextCursor
    ? "Nothing in the newest posts. Load more looks further back." : "No posts match that. Try another word or filter.";
  const getEpoch = useCallback(() => epochRef.current, []);
  const skeleton = (
    <div className="flex flex-col gap-3 px-4" role="status" aria-label="Loading posts"><div className="community-skeleton-hero" /></div>
  );
  const list = LISTS.find((l) => l.id === filter.list);
  const circleChips = circles.length > 0 ? circles.map((c) => ({ slug: c.slug, label: c.name })) : QUICK_CIRCLES;

  return (
    <MotionConfig reducedMotion="user">
      <main className="community-workspace-main mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-12">
        <Suspense fallback={null}>
          <ClubLink open={filter.club} onChange={(club) => updateFilter(club ? { section: "feed", club } : {})} />
        </Suspense>
        {isMember ? <h1 className="sr-only">JADOS Community</h1> : (
          <PageTitle eyebrow="Just A Dash Of Sugar · Just A Dash Of Salt" title="JADOS Community" />
        )}
        {acct.error && (
          <Notice
            tone="error" title={acct.error}
            action={{
              label: "Retry",
              onClick: () => { setAcct((p) => ({ ...p, loading: true })); void fetchAccount(currentAccountOrNull()); },
            }}
          />
        )}
        {acct.accessError && <Notice tone="error" title={acct.accessError} />}
        {acct.leftNotice && (
          <div ref={leftNoticeRef} tabIndex={-1} className="outline-none">
            <Notice tone="info" title={acct.leftNotice} onDismiss={() => setAcct((p) => ({ ...p, leftNotice: null }))} />
          </div>
        )}
        {acct.loading && !me && (
          <div className="shell" role="status" aria-label="Loading JADOS Community"><div className="community-skeleton-hero" /></div>
        )}

        {!acct.loading && !isMember && (
          <>
            {acct.minorLocked ? (
              <CardFrame as="section" size="md" title="18+ Community" meta="Private planning stays active">
                <p className="m-0 pt-2 text-body-md text-graphite">Private planning stays active — JADOS Community requires 18+.</p>
              </CardFrame>
            ) : (me || !acct.error) && <>
              {filter.club && <Notice tone="info" title="You opened a link to a club. Join the community to see it." />}
              <GateHero onJoin={() => setSheet({ kind: "optIn" })} />
            </>}
            <PrivateLearningView
              eyebrow={acct.minorLocked ? "Private learning · Zero social access" : "Private learning · No opt-in needed"}
            />
            {me?.socialOptedIn && (
              <CardFrame as="section" size="md" title="Community membership" meta="Your account is still opted in">
                <div className="mt-3"><LeaveCommunityControl onLeft={handleLeft} /></div>
              </CardFrame>
            )}
            {!acct.minorLocked && (
              <AnimatePresence>
                {sheet?.kind === "optIn" && (
                  <OptInSheet
                    tribe={tribe} onTribeChange={setTribe} getSessionEpoch={getEpoch}
                    onMinorLocked={() => setAcct((p) => ({ ...p, minorLocked: true }))}
                    onClearAccessError={() => setAcct((p) => ({ ...p, accessError: null }))}
                    onJoined={applyMe} onRefetchAccount={fetchAccount} onClose={closeSheet}
                  />
                )}
              </AnimatePresence>
            )}
          </>
        )}

        {isMember && me && (
          <>
            <CommunityTop
              posts={visiblePosts} me={me.profile} saved={filter.list !== null} activeSegment={activeSeg} onSelectSegment={selectSeg}
              onSelectPost={showPost}
              messages={() => setSheet({ kind: "dm", post: null, recipient: null })}
              create={() => setSheet({ kind: "composer", run: publishedRef.current })}
              profile={() => { setShowProfile((p) => !p); scrollTop(); }}
              discover={() => { updateFilter({ section: "discover" }); scrollTop(); }}
              following={() => selectSeg("following")}
              showSaved={() => { updateFilter({ section: "feed", list: filter.list ? null : "saved" }); scrollTop(); }}
            />
            <div className="community-train-row">
              <Button variant="ghost" size="md" onClick={() => setSheet({ kind: "people" })}>Find people</Button>
              <Link href="/train" className={buttonClasses({ variant: "ghost", size: "md" })}>1-to-1 activity shares on Train</Link>
            </div>
            {showProfile && (
              <ProfilePanel
                key={sessionEpoch} me={me} circles={circles}
                // Tribe, city and circles also set the order of the feed.
                onSaved={(u) => {
                  if (getEpoch() !== sessionEpoch) return;
                  shiftRef.current += 1; applyMe(u);
                  if (u.profile) setFeed((f) => (f.person?.publicProfileId === u.profile!.publicProfileId ? { ...f, person: u.profile } : f));
                }}
                onCircleToggled={(id, joined) => {
                  shiftRef.current += 1;
                  setCircles((p) => p.map((c) => (c.id === id ? { ...c, joined } : c)));
                }}
                onLeft={handleLeft} onClose={() => setShowProfile(false)} blockChanges={blockChanges} onUnblocked={unblocked}
                onYourPosts={() => { if (me.profile) openPerson(me.profile.handle); }}
              />
            )}

            {actionErr && (
              // Sticky: a like, a follow or a post can fail while the person is far down the feed.
              <Notice
                className="sticky top-[calc(var(--safe-top)+12px)] z-30" tone="error" title={actionErr.msg} onDismiss={() => setActionErr(null)}
                action={actionErr.adaptPost ? {
                  label: "Adapt for me",
                  onClick: () => { const p = actionErr.adaptPost!; setActionErr(null); setSheet({ kind: "adapt", post: p }); },
                } : undefined}
              />
            )}
            {done && !actionErr && (
              <div ref={doneRef} tabIndex={-1} className="sticky top-[calc(var(--safe-top)+12px)] z-30 outline-none">
                <Notice tone="success" title={done.msg} onDismiss={() => setDone(null)}
                  action={done.undo && { label: "Undo", onClick: done.undo }} />
              </div>
            )}
            {feed.error && filter.section !== "clubs" && (
              <Notice
                tone="error" title={feed.error}
                action={{
                  label: "Try again",
                  onClick: () => {
                    if (feed.errorKind === "more" && feed.nextCursor) void fetchFeed(feed.nextCursor);
                    else { setFeed((p) => ({ ...p, settledKey: null })); void fetchFeed(); }
                  },
                }}
              />
            )}
            {filter.section === "clubs" ? (
              <ClubsPanel
                viewerHandle={me.profile?.handle ?? null}
                onReportClub={(c) => report({ targetKind: "club", targetId: c.id, label: `club "${c.name}"` })} onOpenClub={(c) => openClub(c.slug)}
              />
            ) : filter.section === "discover" ? (
              <Discover
                posts={visiblePosts} query={filter.discover} onQuery={(discover) => updateFilter({ section: "discover", discover })}
                onSelectPost={showPost} empty={feedLoading ? skeleton : !feed.error && <p className="postNotice">{nothingFound}</p>}
                status={feedLoading ? "Loading posts" : feed.error ? "" : visiblePosts.length
                  ? `${visiblePosts.length} ${visiblePosts.length === 1 ? "post" : "posts"}` : nothingFound}
              />
            ) : (
              <>
                <div
                  id="community-feed" role="region" tabIndex={-1} className="flex snap-y snap-mandatory flex-col overflow-y-auto outline-none"
                  data-testid="community-feed" aria-label="JADOS Community feed"
                >
                  {filter.list ? (
                    <div className="order-first mb-3 flex flex-wrap items-center gap-1 px-3" role="group" aria-label="Your lists">
                      {LISTS.map((l) => (
                        <Chip key={l.id} selected={filter.list === l.id} onClick={() => updateFilter({ list: l.id })}>{l.label}</Chip>
                      ))}
                      <Button variant="ghost" size="md" className="ml-auto" onClick={allPosts}>All posts</Button>
                    </div>
                  ) : filter.person ? (
                    <PersonHeader
                      handle={filter.person} person={feed.person} isSelf={feed.person?.publicProfileId === me.profile?.publicProfileId}
                      blocking={blocked.some((b) => b.publicProfileId === feed.person?.publicProfileId)}
                      onBack={allPosts} onFollow={(p) => follow(p, (action) => actOnPerson(p.handle, action))}
                      onMessage={(p) => setSheet({ kind: "dm", post: null, recipient: p })}
                      onReport={(p) => setSheet({
                        kind: "report", target: { targetKind: "profile", targetId: p.publicProfileId, label: `@${p.handle}` },
                      })}
                      onBlock={(p) => block(p, () => actOnPerson(p.handle, "block"))}
                    />
                  ) : filter.club ? (
                    <ClubPage
                      key={filter.club} slug={filter.club} viewerHandle={me.profile?.handle ?? null} members={clubMembers}
                      club={feed.club && { ...feed.club, memberCount: feed.club.memberCount - (feed.members.length - clubMembers.length) }}
                      onBack={allClubs} onOpenPerson={openPerson} onReport={report} onDoubt={clubChanged}
                      onChange={(id, fn) => { clubEditsRef.current += 1; setFeed((f) => (f.club?.id === id ? { ...f, club: fn(f.club) } : f)); }}
                      onMembership={() => {
                        // The club can be open again by now, with an answer on its way from before the change.
                        if (latest.current.filter.club !== filter.club) return;
                        // Who left sees the members and their posts here no longer, and a new member sees them now.
                        setFeed((f) => ({ ...f, posts: [], members: [], nextCursor: null, settledKey: null }));
                        void latest.current.fetchFeed();
                        // The button that was pressed was off for a moment, which takes the keyboard from it.
                        if (document.activeElement === document.body) focusView();
                      }}
                    />
                  ) : filter.found ? (
                    <div className="order-first px-3.5 pb-3">
                      <Button variant="secondary" size="md" onClick={backToDiscover}>Back to Discover</Button>
                    </div>
                  ) : filter.tab !== "following" && (
                    <div className="flex flex-col gap-2" id="feed-filters">
                      {me.profile && (
                        <Tag tone={me.profile.tribe === "sweet" ? "yellow" : "olive"}>
                          {me.profile.tribe === "sweet" ? "Sugar" : "Salt"}
                        </Tag>
                      )}
                      <div role="group" aria-label="Feed filter" className="pill-in flex gap-1 rounded-full p-1">
                        {FEED_TABS.map((i) => (
                          <Chip key={i.id} selected={filter.tab === i.id} onClick={() => updateFilter({ tab: i.id })}>
                            {i.label}
                          </Chip>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Circles">
                        {circleChips.map((c) => (
                          <Chip
                            key={c.slug} selected={filter.circle === c.slug}
                            onClick={() => updateFilter({ circle: filter.circle === c.slug ? null : c.slug })}
                          >
                            {c.label}
                          </Chip>
                        ))}
                      </div>
                      <SearchField
                        id="community-search" label="Search city or tag" value={filter.search}
                        onValueChange={(search) => updateFilter({ search })}
                        placeholder='Search city or tag (e.g. "LA", "under $8")'
                      />
                    </div>
                  )}
                  {visiblePosts.length === 0 && (feedLoading ? skeleton : list ? (
                    <EmptyState title="Nothing here yet" body={list.empty} />
                  ) : filter.person ? feed.person && !blocked.some((b) => b.publicProfileId === feed.person?.publicProfileId) && (
                    <EmptyState title="No posts yet" body={`Posts by @${filter.person} show here.`} />
                  ) : filter.club ? feed.club?.joined && !feed.error && (
                    <EmptyState title="No posts yet" body="Posts by the members of this club show here." />
                  ) : (
                    <EmptyState
                      title="No posts in this view yet"
                      body="Share a meal, under-$8 find, recipe, or routine to kick off this circle."
                      action={<Button variant="primary" size="md" onClick={() => setSheet({ kind: "composer", run: publishedRef.current })}>Create first post</Button>}
                    />
                  ))}
                  {visiblePosts.map((post) => (
                    <PostMediaCard
                      key={post.id} post={post} active={post.id === currentPostId}
                      viewerProfileId={me.profile?.publicProfileId ?? null}
                      onLike={onLike} onSaveRecipe={onSave}
                      onAdaptRecipe={(p) => { setActionErr(null); setSheet({ kind: "adapt", post: p }); }}
                      onOpenComments={(p) => setSheet({ kind: "comments", post: p })}
                      // Your own post goes to someone you pick: nobody can be sent a message by themself.
                      onShareDm={(p) => setSheet({
                        kind: "dm", post: p, recipient: p.author.publicProfileId === me.profile?.publicProfileId ? null : p.author,
                      })}
                      onToggleFollow={onFollow} onHide={onHide} hidden={filter.list === "hidden"} onBlock={onBlock} onWithdraw={onWithdraw}
                      onEdit={(p) => { setActionErr(null); setSheet({ kind: "composer", post: p }); }}
                      onReport={(p) => setSheet({
                        kind: "report", target: { targetKind: "post", targetId: p.id, label: `post by @${p.author.handle}` },
                      })}
                      onTagClick={onTag} onOpenAuthor={openPerson}
                      registerRef={(el) => { if (el) cardRefs.current.set(post.id, el); else cardRefs.current.delete(post.id); }}
                    />
                  ))}
                </div>
              </>
            )}
            {filter.section !== "clubs" && feed.nextCursor && !feedLoading && (
              <div className="flex justify-center pt-1">
                <Button
                  variant="secondary" size="md" disabled={feed.loadingMore}
                  status={feed.loadingMore ? "pending" : "idle"}
                  onClick={() => { void fetchFeed(feed.nextCursor ?? undefined); }}
                >
                  Load more
                </Button>
              </div>
            )}
            {(filter.section === "discover" || (filter.section === "feed" && !filter.list && !filter.person && !filter.club && !feedLoading && !visiblePosts.length && !feed.nextCursor)) && (
              <div className="pt-4"><PrivateLearningView eyebrow="Private learning · Only you see this" /></div>
            )}

            <AnimatePresence>
              {sheet?.kind === "composer" && (
                <PostComposerSheet
                  key={sheet.post?.id ?? `new-${sheet.run}`} editing={sheet.post}
                  defaultTribe={me.profile?.tribe ?? "sweet"} defaultCity={me.profile?.city ?? ""}
                  onClose={closeSheet}
                  // The whole post, because a mark or a recipe that is gone has no field in the answer. The author's text changes no likes.
                  onPublished={sheet.post ? (c) => {
                    shiftRef.current += 1;
                    patchPosts((ps) => ps.map((p) => (p.id === c.id ? { ...c, likeCount: p.likeCount, commentCount: p.commentCount,
                      saveCount: p.saveCount, viewerLiked: p.viewerLiked, viewerSaved: p.viewerSaved } : p)));
                  } : (c) => {
                    publishedRef.current += 1;
                    // A list, a search or another person's posts are the server's answer, so the new post stays out of them. Another view can be open by now.
                    const { filter: open, club } = latest.current;
                    if (open.list || (isFound(open) && isSearch(discoverParams(open.discover))) || (open.person && open.person !== me.profile?.handle)
                      || (open.club && !club?.joined)) {
                      setDone({ msg: "Your post is in the feed." });
                    } else patchPosts((ps) => [c, ...ps]);
                  }}
                  onFailed={(msg) => { if (getEpoch() === sessionEpoch) setActionErr({ msg }); }}
                />
              )}
              {sheet?.kind === "people" && <FindPeopleSheet onOpen={openPerson} onClose={closeSheet} />}
              {sheet?.kind === "comments" && (
                <CommentsSheet
                  post={sheet.post} onClose={closeSheet}
                  onCommentAdded={(id) => patchPosts((ps) => ps.map((p) => (p.id === id ? { ...p, commentCount: p.commentCount + 1 } : p)))}
                />
              )}
              {sheet?.kind === "adapt" && (
                <AdaptRecipeSheet
                  key={sheet.post.id} post={sheet.post} onClose={closeSheet}
                  onSaved={(id) => patchPosts((ps) => ps.map((p) => (
                    p.id === id && !p.viewerSaved ? { ...p, viewerSaved: true, saveCount: p.saveCount + 1 } : p
                  )))}
                />
              )}
              {sheet?.kind === "dm" && (
                <MessagesSheet initialSharedPost={sheet.post} initialRecipient={sheet.recipient} onClose={closeSheet} />
              )}
              {sheet?.kind === "report" && (
                <ReportSheet
                  // Opened for the next thing while it closes, it would still say that the last report is received.
                  key={`${sheet.target.targetKind}:${sheet.target.targetId}`} target={sheet.target} onClose={closeSheet}
                  onSubmitted={() => {
                    if (sheet.target.targetKind === "post") patchPosts((ps) => ps.filter((p) => p.id !== sheet.target.targetId));
                  }}
                />
              )}
            </AnimatePresence>
          </>
        )}
      </main>
    </MotionConfig>
  );
}
