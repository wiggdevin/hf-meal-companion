"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { AnimatePresence, MotionConfig } from "motion/react";
import CommunityTop from "@/components/jados/CommunityTop";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import Notice from "@/components/ui/Notice";
import PageTitle from "@/components/ui/PageTitle";
import { lazySheet, useIdlePreload } from "@/components/ui/lazy-sheet";
import ClubsPanel from "@/components/social/ClubsPanel";
import CommentsSheet from "@/components/social/CommentsSheet";
import CommunityFeed from "@/components/social/CommunityFeed";
import CommunityFeedFilters from "@/components/social/CommunityFeedFilters";
import CommunityOptInCard from "@/components/social/CommunityOptInCard";
import MessagesSheet from "@/components/social/MessagesSheet";
import PostComposerSheet from "@/components/social/PostComposerSheet";
import PrivateLearningView from "@/components/social/PrivateLearningView";
import ProfilePanel, { LeaveCommunityControl } from "@/components/social/ProfilePanel";
import ReportSheet from "@/components/social/ReportSheet";
import { useCommunityWorkspace } from "@/components/social/useCommunityWorkspace";
import { currentAccountOrNull } from "@/lib/device/account";

const AdaptRecipeSheet = lazySheet(
  () => import("@/components/social/AdaptRecipeSheet"),
  "Adapt for me",
);
const LAZY_SHEETS = [AdaptRecipeSheet];

export default function CommunityWorkspace() {
  const ws = useCommunityWorkspace();
  const leftNoticeRef = useRef<HTMLDivElement | null>(null);
  useIdlePreload(LAZY_SHEETS);

  useEffect(() => {
    if (ws.leftNotice) leftNoticeRef.current?.focus();
  }, [ws.leftNotice]);

  return (
    <MotionConfig reducedMotion="user">
      <main
        className="mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-12"
        style={{ paddingTop: "calc(var(--safe-top) + 20px)" }}
      >
        {ws.isMember ? (
          <h1 className="sr-only">JADOS Community</h1>
        ) : (
          <PageTitle
            eyebrow="Just A Dash Of Sugar · Just A Dash Of Salt"
            title="JADOS Community"
          />
        )}

        {ws.meError && (
          <Notice
            tone="error"
            title={ws.meError}
            action={{
              label: "Retry",
              onClick: () => {
                ws.setMeLoading(true);
                void ws.fetchAccountSocial(currentAccountOrNull());
              },
            }}
          />
        )}

        {ws.accessError && <Notice tone="error" title={ws.accessError} />}

        {ws.leftNotice && (
          <div ref={leftNoticeRef} tabIndex={-1} className="outline-none">
            <Notice tone="info" title={ws.leftNotice} onDismiss={() => ws.setLeftNotice(null)} />
          </div>
        )}

        {ws.meLoading && !ws.me && (
          <div className="shell" role="status" aria-label="Loading JADOS Community">
            <div className="surface h-48 rounded-[24px] bg-fog" />
          </div>
        )}

        {!ws.meLoading && ws.minorLocked && (
          <>
            <CardFrame as="section" size="md" title="18+ Community" meta="Private planning stays active">
              <p className="m-0 pt-2 text-body-md text-graphite">
                Private planning stays active — JADOS Community requires 18+.
              </p>
            </CardFrame>
            <PrivateLearningView eyebrow="Private learning · Zero social access" />
          </>
        )}

        {!ws.meLoading && !ws.minorLocked && !ws.isMember && (
          <>
            <CommunityOptInCard
              tribe={ws.tribe}
              onTribeChange={ws.setTribe}
              getSessionEpoch={ws.getSessionEpoch}
              onMinorLocked={() => ws.setMinorLocked(true)}
              onClearAccessError={() => ws.setAccessError(null)}
              onJoined={ws.applySocialMe}
              onRefetchAccount={ws.fetchAccountSocial}
            />
            <PrivateLearningView eyebrow="Private learning · No opt-in needed" />
          </>
        )}

        {!ws.meLoading && !ws.isMember && ws.me?.socialOptedIn && (
          <CardFrame as="section" size="md" title="Community membership" meta="Your account is still opted in">
            <div className="mt-3">
              <LeaveCommunityControl onLeft={ws.handleCommunityLeft} />
            </div>
          </CardFrame>
        )}

        {ws.isMember && ws.me && (
          <>
            <CommunityTop
              posts={ws.visiblePosts}
              me={ws.me.profile}
              saved={ws.savedOnly}
              messages={() => { ws.setDmPost(null); ws.setDmRecipient(null); ws.setDmOpen(true); }}
              create={() => ws.setComposerOpen(true)}
              profile={() => { ws.setShowProfile((prev) => !prev); window.scrollTo({ top: 0 }); }}
              discover={() => {
                ws.setSection("feed");
                document.getElementById("feed-filters")?.scrollIntoView({ block: "start" });
              }}
              following={() => {
                ws.setSection("feed");
                if (ws.tab !== "following") { ws.resetFeedState(); ws.setTab("following"); }
              }}
              showSaved={() => {
                ws.setSection("feed");
                ws.setSavedOnly((prev) => !prev);
                window.scrollTo({ top: 0 });
              }}
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div role="group" aria-label="Community view" className="pill-in flex gap-1 rounded-full p-1">
                <Chip selected={ws.section === "feed"} onClick={() => ws.setSection("feed")}>
                  Feed
                </Chip>
                <Chip selected={ws.section === "clubs"} onClick={() => ws.setSection("clubs")}>
                  Clubs &amp; Challenges
                </Chip>
              </div>
              <Link
                href="/train"
                className="text-caption font-medium text-link underline-offset-2 hover:underline"
              >
                1-to-1 activity shares on Train
              </Link>
            </div>

            {ws.savedOnly && (
              <Button variant="secondary" onClick={() => ws.setSavedOnly(false)}>
                Saved in this feed · Show all
              </Button>
            )}

            {ws.showProfile && (
              <ProfilePanel
                key={ws.sessionEpoch}
                me={ws.me}
                circles={ws.circles}
                onSaved={(updated) => {
                  if (ws.getSessionEpoch() !== ws.sessionEpoch) return;
                  ws.applySocialMe(updated);
                }}
                onCircleToggled={(circleId, joined) => {
                  ws.setCircles((prev) => prev.map((c) => (c.id === circleId ? { ...c, joined } : c)));
                }}
                onLeft={ws.handleCommunityLeft}
                onClose={() => ws.setShowProfile(false)}
              />
            )}

            {ws.section === "clubs" ? (
              <ClubsPanel
                viewerHandle={ws.me.profile?.handle ?? null}
                onReportClub={(club) =>
                  ws.setReportTarget({
                    targetKind: "club",
                    targetId: club.id,
                    label: `club "${club.name}"`,
                  })
                }
              />
            ) : (
              <>
                {ws.actionError && (
                  <Notice
                    tone="error"
                    title={ws.actionError}
                    action={
                      ws.actionErrorAdaptPost
                        ? {
                            label: "Adapt for me",
                            onClick: () => {
                              const target = ws.actionErrorAdaptPost;
                              ws.setActionError(null);
                              ws.setActionErrorAdaptPost(null);
                              ws.setAdaptPost(target);
                            },
                          }
                        : undefined
                    }
                    onDismiss={() => {
                      ws.setActionError(null);
                      ws.setActionErrorAdaptPost(null);
                    }}
                  />
                )}

                {ws.feedError && (
                  <Notice
                    tone="error"
                    title={ws.feedError}
                    action={{
                      label: "Try again",
                      onClick: () => {
                        if (ws.feedErrorKind === "more" && ws.nextCursor) {
                          void ws.handleLoadMore();
                        } else {
                          ws.setSettledFeedKey(null);
                          void ws.fetchFeed();
                        }
                      },
                    }}
                  />
                )}

                <CommunityFeed
                  posts={ws.visiblePosts}
                  afterFirst={
                    <CommunityFeedFilters
                      visiblePosts={ws.visiblePosts}
                      profile={ws.me.profile}
                      tab={ws.tab}
                      circles={ws.circles}
                      activeCircle={ws.activeCircle}
                      searchQuery={ws.searchQuery}
                      onTabChange={(next) => {
                        if (next !== ws.tab) { ws.resetFeedState(); ws.setTab(next); }
                      }}
                      onCircleToggle={(slug) => {
                        ws.resetFeedState();
                        ws.setActiveCircle((prev) => (prev === slug ? null : slug));
                      }}
                      onSearchChange={(value) => { ws.resetFeedState(); ws.setSearchQuery(value); }}
                    />
                  }
                  loading={ws.feedLoading}
                  viewerProfileId={ws.me.profile?.publicProfileId ?? null}
                  onLike={(post) => { void ws.handleLike(post); }}
                  onSaveRecipe={(post) => { void ws.handleSaveRecipe(post); }}
                  onAdaptRecipe={(post) => {
                    ws.setActionError(null);
                    ws.setActionErrorAdaptPost(null);
                    ws.setAdaptPost(post);
                  }}
                  onOpenComments={(post) => ws.setCommentPost(post)}
                  onShareDm={(post) => {
                    ws.setDmPost(post);
                    ws.setDmRecipient(post.author);
                    ws.setDmOpen(true);
                  }}
                  onToggleFollow={(post) => { void ws.handleFollow(post); }}
                  onBlock={(post) => { void ws.handleBlock(post); }}
                  onReport={(post) =>
                    ws.setReportTarget({
                      targetKind: "post",
                      targetId: post.id,
                      label: `post by @${post.author.handle}`,
                    })
                  }
                  onWithdraw={(post) => { void ws.handleWithdraw(post); }}
                  onTagClick={(clickedTag) => { ws.resetFeedState(); ws.setSearchQuery(clickedTag); }}
                  onCreatePost={() => ws.setComposerOpen(true)}
                />

                {ws.nextCursor && !ws.feedLoading && (
                  <div className="flex justify-center pt-1">
                    <Button
                      variant="secondary"
                      size="md"
                      disabled={ws.loadingMore}
                      status={ws.loadingMore ? "pending" : "idle"}
                      onClick={() => { void ws.handleLoadMore(); }}
                    >
                      Load more
                    </Button>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {ws.isMember && (
          <AnimatePresence>
            {ws.composerOpen && (
              <PostComposerSheet
                defaultTribe={ws.me?.profile?.tribe ?? "sweet"}
                defaultCity={ws.me?.profile?.city ?? ""}
                onClose={() => ws.setComposerOpen(false)}
                onPublished={(created) => { ws.setPosts((prev) => [created, ...prev]); }}
              />
            )}
            {ws.commentPost && (
              <CommentsSheet
                post={ws.commentPost}
                onClose={() => ws.setCommentPost(null)}
                onCommentAdded={(postId) => {
                  ws.setPosts((prev) =>
                    prev.map((p) => (p.id === postId ? { ...p, commentCount: p.commentCount + 1 } : p)),
                  );
                }}
              />
            )}
            {ws.adaptPost && (
              <AdaptRecipeSheet
                key={ws.adaptPost.id}
                post={ws.adaptPost}
                onClose={() => ws.setAdaptPost(null)}
                onSaved={(postId) => {
                  ws.setPosts((prev) =>
                    prev.map((p) =>
                      p.id === postId && !p.viewerSaved
                        ? { ...p, viewerSaved: true, saveCount: p.saveCount + 1 }
                        : p,
                    ),
                  );
                }}
              />
            )}
            {ws.dmOpen && (
              <MessagesSheet
                initialSharedPost={ws.dmPost}
                initialRecipient={ws.dmRecipient}
                onClose={() => {
                  ws.setDmOpen(false);
                  ws.setDmPost(null);
                  ws.setDmRecipient(null);
                }}
              />
            )}
            {ws.reportTarget && (
              <ReportSheet
                target={ws.reportTarget}
                onClose={() => ws.setReportTarget(null)}
                onSubmitted={() => {
                  if (ws.reportTarget?.targetKind === "post") {
                    const id = ws.reportTarget.targetId;
                    ws.setPosts((prev) => prev.filter((p) => p.id !== id));
                  }
                }}
              />
            )}
          </AnimatePresence>
        )}
      </main>
    </MotionConfig>
  );
}
