// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { bindAccount, markAccountReady } from "@/lib/device/account";
import { makeMe, makePost, mockSocialFetch, setupSocialUi, UI_USER_1 } from "./_ui-harness";

setupSocialUi();

describe("the join page when the membership check fails", () => {
  it("is not offered to someone who may be a member already, and Retry opens the feed", async () => {
    let up = false;
    mockSocialFetch({
      profileGet: () => (up ? Response.json(makeMe()) : Response.json({ error: "social_unavailable", message: "Try later." }, { status: 503 })),
    }, { posts: [makePost({ caption: "Quick lentil soup" })] });
    render(<CommunityWorkspace />);
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "Join the community" })).toBeNull();
    expect(screen.getByText(/No opt-in needed/)).toBeTruthy();

    up = true;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Quick lentil soup")).toBeTruthy();
  });

  it("is still offered to an account that the server says has not joined", async () => {
    mockSocialFetch({}, { me: makeMe({ socialOptedIn: false, hasProfile: false, profile: null }) });
    render(<CommunityWorkspace />);
    expect(await screen.findByRole("button", { name: "Join the community" })).toBeTruthy();
  });

  it("stays for that account when a later check fails", async () => {
    let up = true;
    mockSocialFetch({
      profileGet: () => (up ? Response.json(makeMe({ socialOptedIn: false, hasProfile: false, profile: null })) : Response.json({ error: "social_unavailable" }, { status: 503 })),
    });
    render(<CommunityWorkspace />);
    await screen.findByRole("button", { name: "Join the community" });
    up = false;
    act(() => { markAccountReady(bindAccount(UI_USER_1)); });
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: "Join the community" })).toBeTruthy();
  });
});
