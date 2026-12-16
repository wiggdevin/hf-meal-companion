"use client";

import type { Dispatch, SetStateAction } from "react";
import { AnimatePresence } from "motion/react";
import CommentsSheet from "@/components/social/CommentsSheet";
import MessagesSheet from "@/components/social/MessagesSheet";
import PostComposerSheet from "@/components/social/PostComposerSheet";
import ReportSheet, { type ReportTarget } from "@/components/social/ReportSheet";
import { lazySheet, useIdlePreload } from "@/components/ui/lazy-sheet";
import type { SocialPostView, SocialProfilePublic, Tribe } from "@/lib/social/types";

const AdaptRecipeSheet = lazySheet(
  () => import("@/components/social/AdaptRecipeSheet"),
  "Adapt for me",
);
const MEMBER_LAZY_SHEETS = [AdaptRecipeSheet];

export default function CommunityMemberSheets({
  defaultTribe,
  defaultCity,
  composerOpen,
  onCloseComposer,
  commentPost,
  onCloseComments,
  adaptPost,
  onCloseAdapt,
  dmOpen,
  dmPost,
  dmRecipient,
  onCloseDm,
  reportTarget,
  onCloseReport,
  setPosts,
}: {
  defaultTribe: Tribe;
  defaultCity: string;
  composerOpen: boolean;
  onCloseComposer: () => void;
  commentPost: SocialPostView | null;
  onCloseComments: () => void;
  adaptPost: SocialPostView | null;
  onCloseAdapt: () => void;
  dmOpen: boolean;
  dmPost: SocialPostView | null;
  dmRecipient: SocialProfilePublic | null;
  onCloseDm: () => void;
  reportTarget: ReportTarget | null;
  onCloseReport: () => void;
  setPosts: Dispatch<SetStateAction<SocialPostView[]>>;
}) {
  useIdlePreload(MEMBER_LAZY_SHEETS);

  return (
    <AnimatePresence>
      {composerOpen && (
        <PostComposerSheet
          defaultTribe={defaultTribe}
          defaultCity={defaultCity}
          onClose={onCloseComposer}
          onPublished={(created) => {
            setPosts((prev) => [created, ...prev]);
          }}
        />
      )}
      {commentPost && (
        <CommentsSheet
          post={commentPost}
          onClose={onCloseComments}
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
          onClose={onCloseAdapt}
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
          onClose={onCloseDm}
        />
      )}
      {reportTarget && (
        <ReportSheet
          target={reportTarget}
          onClose={onCloseReport}
          onSubmitted={() => {
            if (reportTarget.targetKind === "post") {
              const id = reportTarget.targetId;
              setPosts((prev) => prev.filter((p) => p.id !== id));
            }
          }}
        />
      )}
    </AnimatePresence>
  );
}
