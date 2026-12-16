"use client";

import type { Dispatch, SetStateAction } from "react";
import {
  interactPost,
  SocialApiError,
  withdrawSocialPost,
} from "@/components/social/social-client";
import type { SocialPostView } from "@/lib/social/types";

export function useCommunityFeedActions(params: {
  posts: SocialPostView[];
  setPosts: Dispatch<SetStateAction<SocialPostView[]>>;
  feedEpochRef: { current: number };
  setActionError: Dispatch<SetStateAction<string | null>>;
  setActionErrorAdaptPost: Dispatch<SetStateAction<SocialPostView | null>>;
  commentPost: SocialPostView | null;
  setCommentPost: Dispatch<SetStateAction<SocialPostView | null>>;
  adaptPost: SocialPostView | null;
  setAdaptPost: Dispatch<SetStateAction<SocialPostView | null>>;
  actionErrorAdaptPost: SocialPostView | null;
  dmPost: SocialPostView | null;
  setDmPost: Dispatch<SetStateAction<SocialPostView | null>>;
}) {
  const {
    posts,
    setPosts,
    feedEpochRef,
    setActionError,
    setActionErrorAdaptPost,
    commentPost,
    setCommentPost,
    adaptPost,
    setAdaptPost,
    actionErrorAdaptPost,
    dmPost,
    setDmPost,
  } = params;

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
        prev.map((p) => (p.id === post.id ? { ...p, viewerLiked: post.viewerLiked, likeCount: post.likeCount } : p)),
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
      prev.map((p) => (p.id === post.id ? { ...p, viewerSaved: true, saveCount: p.saveCount + 1 } : p)),
    );
    try {
      await interactPost(post.id, { action: "save_recipe" });
    } catch (cause) {
      if (feedEpochRef.current !== epoch) return;
      setPosts((prev) =>
        prev.map((p) => (p.id === post.id ? { ...p, viewerSaved: post.viewerSaved, saveCount: post.saveCount } : p)),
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
    } catch (cause) {
      if (feedEpochRef.current !== epoch) return;
      setPosts((prev) => {
        if (prev.some((p) => p.id === post.id)) return prev;
        const next = [...prev];
        next.splice(removedIndex >= 0 ? Math.min(removedIndex, next.length) : 0, 0, post);
        return next;
      });
      setActionError(cause instanceof Error && cause.message ? cause.message : "Could not withdraw post.");
    }
  }

  return { handleLike, handleSaveRecipe, handleFollow, handleBlock, handleWithdraw };
}
