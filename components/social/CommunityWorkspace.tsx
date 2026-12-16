"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { AnimatePresence, MotionConfig } from "motion/react";
import CommunityTop from "@/components/jados/CommunityTop";
import Discover from "@/components/jados/Discover";
import ClubsPanel from "@/components/social/ClubsPanel";
import CommunityFeed from "@/components/social/CommunityFeed";
import CommunityFeedFilters from "@/components/social/CommunityFeedFilters";
import CommunityGateHero from "@/components/social/CommunityGateHero";
import CommunityMemberSheets from "@/components/social/CommunityMemberSheets";
import type { CommunitySegment } from "@/components/social/CommunitySegments";
import PrivateLearningView from "@/components/social/PrivateLearningView";
import ProfilePanel, { LeaveCommunityControl } from "@/components/social/ProfilePanel";
import { useCommunityWorkspace } from "@/components/social/useCommunityWorkspace";
import Button, { buttonClasses } from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Notice from "@/components/ui/Notice";
import PageTitle from "@/components/ui/PageTitle";
import { lazySheet, useIdlePreload } from "@/components/ui/lazy-sheet";
import { currentAccountOrNull } from "@/lib/device/account";

const OptInSheet = lazySheet(
  () => import("@/components/social/OptInSheet"),
  "Join JADOS Community",
);
const GATE_LAZY_SHEETS = [OptInSheet];

export default function CommunityWorkspace() {
  const ws = useCommunityWorkspace();
  const leftNoticeRef = useRef<HTMLDivElement | null>(null);
  useIdlePreload(GATE_LAZY_SHEETS);

  useEffect(() => {
    if (ws.leftNotice) leftNoticeRef.current?.focus();
  }, [ws.leftNotice]);

  const activeSegment: CommunitySegment =
    ws.section === "clubs"
      ? "clubs"
      : ws.section === "discover"
        ? "discover"
        : ws.tab === "following"
          ? "following"
          : "for_you";

  function handleSelectSegment(next: CommunitySegment) {
    if (next === "clubs" || next === "discover") {
      ws.setSection(next);
      return;
    }
    ws.setSection("feed");
    const targetTab = next === "following" ? "following" : "for_you";
    if (ws.tab !== targetTab) {
      ws.resetFeedState();
      ws.setTab(targetTab);
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <main className="community-workspace-main mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-12">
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
            <div className="community-skeleton-hero" />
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
            <CommunityGateHero onJoinClick={() => ws.setOptInOpen(true)} />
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

        {!ws.meLoading && !ws.minorLocked && !ws.isMember && (
          <AnimatePresence>
            {ws.optInOpen && (
              <OptInSheet
                tribe={ws.tribe}
                onTribeChange={ws.setTribe}
                getSessionEpoch={ws.getSessionEpoch}
                onMinorLocked={() => ws.setMinorLocked(true)}
                onClearAccessError={() => ws.setAccessError(null)}
                onJoined={ws.applySocialMe}
                onRefetchAccount={ws.fetchAccountSocial}
                onClose={() => ws.setOptInOpen(false)}
              />
            )}
          </AnimatePresence>
        )}

        {ws.isMember && ws.me && (
          <>
            <CommunityTop
              posts={ws.visiblePosts}
              me={ws.me.profile}
              saved={ws.savedOnly}
              activeSegment={activeSegment}
              onSelectSegment={handleSelectSegment}
              messages={() => {
                ws.setDmPost(null);
                ws.setDmRecipient(null);
                ws.setDmOpen(true);
              }}
              create={() => ws.setComposerOpen(true)}
              profile={() => {
                ws.setShowProfile((prev) => !prev);
                window.scrollTo({ top: 0 });
              }}
              discover={() => {
                ws.setSection("discover");
                window.scrollTo({ top: 0 });
              }}
              following={() => handleSelectSegment("following")}
              showSaved={() => {
                ws.setSection("feed");
                ws.setSavedOnly((prev) => !prev);
                window.scrollTo({ top: 0 });
              }}
            />

            <div className="community-train-row">
              <Link
                href="/train"
                className={buttonClasses({ variant: "ghost", size: "md" })}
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
            ) : ws.section === "discover" ? (
              <Discover
                posts={ws.visiblePosts}
                onSelectPost={(post) => {
                  ws.setSection("feed");
                  requestAnimationFrame(() => {
                    document.getElementById(`post-${post.id}`)?.scrollIntoView({ block: "center" });
                  });
                }}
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
                    ws.tab !== "following" ? (
                      <CommunityFeedFilters
                        profile={ws.me.profile}
                        tab={ws.tab}
                        circles={ws.circles}
                        activeCircle={ws.activeCircle}
                        searchQuery={ws.searchQuery}
                        onTabChange={(next) => {
                          if (next !== ws.tab) {
                            ws.resetFeedState();
                            ws.setTab(next);
                          }
                        }}
                        onCircleToggle={(slug) => {
                          ws.resetFeedState();
                          ws.setActiveCircle((prev) => (prev === slug ? null : slug));
                        }}
                        onSearchChange={(value) => {
                          ws.resetFeedState();
                          ws.setSearchQuery(value);
                        }}
                      />
                    ) : undefined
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
                  onTagClick={(clickedTag) => {
                    ws.resetFeedState();
                    ws.setSearchQuery(clickedTag);
                  }}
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

            <CommunityMemberSheets
              defaultTribe={ws.me.profile?.tribe ?? "sweet"}
              defaultCity={ws.me.profile?.city ?? ""}
              composerOpen={ws.composerOpen}
              onCloseComposer={() => ws.setComposerOpen(false)}
              commentPost={ws.commentPost}
              onCloseComments={() => ws.setCommentPost(null)}
              adaptPost={ws.adaptPost}
              onCloseAdapt={() => ws.setAdaptPost(null)}
              dmOpen={ws.dmOpen}
              dmPost={ws.dmPost}
              dmRecipient={ws.dmRecipient}
              onCloseDm={() => {
                ws.setDmOpen(false);
                ws.setDmPost(null);
                ws.setDmRecipient(null);
              }}
              reportTarget={ws.reportTarget}
              onCloseReport={() => ws.setReportTarget(null)}
              setPosts={ws.setPosts}
            />
          </>
        )}
      </main>
    </MotionConfig>
  );
}
