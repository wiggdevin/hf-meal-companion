// @vitest-environment jsdom
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { unbindAccount } from "@/lib/device/account";
import { makeAuthor, makeMe, makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

const ACTIVE_ME = makeMe({
  profile: { publicProfileId: "prof-rev-1", handle: "rev_member", displayName: "Rev Member", bio: "Meal prep", tribe: "sweet", city: "Austin", followerCount: 1, followingCount: 1, badges: [] },
});
const FEED_POST = makePost({
  id: "post-stale-1", caption: "Stale community post that must disappear after revocation",
  author: makeAuthor({ publicProfileId: "prof-peer-2", handle: "peer_chef", displayName: "Peer Chef", bio: "Oats", tribe: "sweet", city: "Austin", followerCount: 5 }),
  tribe: "sweet", city: "Austin", mealCostCents: 600, spectrumScore: 88, commentCount: 1,
});

setupSocialUi("10000000-0000-4000-8000-000000000301");

describe("Stale client visibility after revocation (JF-011)", () => {
  it("clears community posts when the signed-in account signs out via unbindAccount", async () => {
    mockSocialFetch({}, { me: ACTIVE_ME, posts: [FEED_POST] });
    render(React.createElement(CommunityWorkspace));
    await screen.findByText(FEED_POST.caption);
    unbindAccount();
    await waitFor(() => expect(screen.queryByText(FEED_POST.caption)).toBeNull());
  });

  it("JF-011a: clears stale posts when a subsequent interaction returns 403 revocation", async () => {
    mockSocialFetch({
      interactPost: () => Response.json({ error: "social_opt_in_required", message: "JADOS community requires an active social opt-in." }, { status: 403 }),
    }, { me: ACTIVE_ME, posts: [FEED_POST] });
    render(React.createElement(CommunityWorkspace));
    await screen.findByText(FEED_POST.caption);
    fireEvent.click(screen.getByRole("button", { name: /^Like/i }));
    await screen.findByRole("alert");
    expect(screen.queryByText(FEED_POST.caption)).toBeNull();
  });

  it("JF-011b: unmounts open CommentsSheet and clears posts when feed reload returns 403 adult_required", async () => {
    let feedCalls = 0;
    mockSocialFetch({
      feedGet: () => {
        feedCalls += 1;
        return feedCalls === 1
          ? Response.json({ items: [FEED_POST], nextCursor: null })
          : Response.json({ error: "adult_required", message: "JADOS community is strictly 18+ with a verified birth date." }, { status: 403 });
      },
    }, { me: ACTIVE_ME });
    render(React.createElement(CommunityWorkspace));
    await screen.findByText(FEED_POST.caption);
    fireEvent.click(screen.getByRole("button", { name: /^Comment\b/i }));
    await screen.findByLabelText("Add a supportive comment");
    fireEvent.click(screen.getByRole("button", { name: "Salty (Salt)" }));
    await screen.findByRole("alert");
    expect(screen.queryByLabelText("Add a supportive comment")).toBeNull();
    expect(screen.queryByText(FEED_POST.caption)).toBeNull();
  });

  it("JF-008: shows launch-restricted notice on comments and messages without revoking posts", async () => {
    const restricted = () => Response.json({ error: "launch_restricted" }, { status: 403 });
    mockSocialFetch({ commentsGet: restricted, messagesGet: restricted }, { me: ACTIVE_ME, posts: [FEED_POST] });
    render(React.createElement(CommunityWorkspace));
    await screen.findByText(FEED_POST.caption);

    fireEvent.click(screen.getByRole("button", { name: /Comment/i }));
    await screen.findByText("Comments and messages aren’t open yet.");
    expect(screen.queryByLabelText("Add a supportive comment")).toBeNull();
    expect(screen.getByText(FEED_POST.caption)).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Comments" })).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Share via DM" }));
    await screen.findByText("Comments and messages aren’t open yet.");
    expect(screen.queryByLabelText("Message")).toBeNull();
    expect(screen.getByText(FEED_POST.caption)).toBeTruthy();
  });
});
