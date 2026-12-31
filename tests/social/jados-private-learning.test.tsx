// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ClubCard from "@/components/social/ClubCard";
import ClubsPanel from "@/components/social/ClubsPanel";
import CommunityOptInCard from "@/components/social/CommunityOptInCard";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import DmPreferencesCard from "@/components/social/DmPreferencesCard";
import PrivateLearningView from "@/components/social/PrivateLearningView";
import ReportSheet from "@/components/social/ReportSheet";
import { makeAuthor, makeClub, makeMe, makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

const ACTIVE_ME = makeMe({
  profile: { publicProfileId: "prof-member-1", handle: "steady_runner", displayName: "Steady Runner", bio: "Zone 2 & oats", tribe: "sweet", city: "Austin", followerCount: 2, followingCount: 3, badges: [] },
});
const SAMPLE_POST = makePost({
  id: "post-feed-1", caption: "Post-lift turkey rice bowl", tags: ["high-protein"], likeCount: 3, saveCount: 1,
  author: makeAuthor({ publicProfileId: "prof-peer-2", handle: "peer_cook", displayName: "Peer Cook", city: "Austin" }),
});
const SAMPLE_CLUB = makeClub();
const REPORT_TARGET = { targetKind: "post" as const, targetId: SAMPLE_POST.id, label: "post by @peer_cook" };

setupSocialUi("10000000-0000-4000-8000-000000000801");

describe("PrivateLearningView (07a fallback)", () => {
  it("filters private learning guides by topic and expands takeaways with >=44px button controls and zero network calls", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(<PrivateLearningView />);
    expect(screen.getByTestId("private-learning-view")).toBeTruthy();
    expect(screen.getByText("Building balanced, filling meals")).toBeTruthy();
    expect(screen.getByText("Fueling before and after runs or lifts")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Recovery" }));
    expect(screen.getByText("Sleep, hydration, and fatigue signals")).toBeTruthy();
    expect(screen.queryByText("Building balanced, filling meals")).toBeNull();

    const readBtn = screen.getByRole("button", { name: "Read" });
    expect(readBtn.className).toContain("btn-md");
    expect(readBtn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(readBtn);
    expect(screen.getByRole("button", { name: "Hide" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/scale back workout intensity before cutting nutrition/i)).toBeTruthy();
    for (const [name, href] of [[/Open Today/i, "/"], [/Open Train/i, "/train"]] as const) {
      const link = screen.getByRole("link", { name });
      expect(link.getAttribute("href")).toBe(href);
      expect(link.className).toContain("btn-md");
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("renders PrivateLearningView for minor/ineligible and opted-out accounts without fetching social feeds or clubs", async () => {
    const fetchSpy = mockSocialFetch({
      profileGet: () => Response.json(makeMe({ adultVerified: false, hasProfile: false, tribe: null, socialOptedIn: false, profile: null })),
    });
    render(<CommunityWorkspace />);
    await screen.findByTestId("private-learning-view");
    expect(screen.getByRole("heading", { name: "Join JADOS Community" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Join the community" }));
    fireEvent.change(await screen.findByLabelText("Date of birth (18+ check)"), { target: { value: "2014-06-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("Private planning stays active — JADOS Community requires 18+.");
    expect(screen.getByTestId("private-learning-view")).toBeTruthy();
    const urls = fetchSpy.mock.calls.map(([u]) => String(u));
    for (const blocked of ["/api/social/feed", "/api/social/clubs", "/api/social/circles"]) {
      expect(urls.some((u) => u.includes(blocked))).toBe(false);
    }
  });
});

describe("ClubCard & ClubsPanel", () => {
  const clubProps = { isCreator: false, busyId: null, onToggleClub: vi.fn(), onToggleChallenge: vi.fn(), onShowCount: vi.fn(), onCreateChallenge: vi.fn(async () => true) };

  it("unjoined with report control: renders metadata, Join, and Report callback", () => {
    const onReport = vi.fn();
    render(<ClubCard club={SAMPLE_CLUB} {...clubProps} onReportClub={onReport} />);
    expect(screen.getByText("Austin Tempo Runners")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Report club Austin Tempo Runners" }));
    expect(onReport).toHaveBeenCalledWith(SAMPLE_CLUB);
  });

  it("joined with challenge form: toggles accessible challenge creation disclosure", () => {
    render(<ClubCard club={{ ...SAMPLE_CLUB, joined: true, viewerRole: "member" }} {...clubProps} />);
    const toggle = screen.getByRole("button", { name: "+ Start a challenge" });
    expect(toggle.className).toContain("btn-md");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Cancel challenge" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByLabelText("Challenge title")).toBeTruthy();
  });

  it("loaded clubs list and empty filter state: renders fetched clubs and empty prompt", async () => {
    mockSocialFetch({ clubsGet: () => Response.json({ clubs: [SAMPLE_CLUB] }) });
    const { unmount } = render(<ClubsPanel viewerHandle="steady_runner" />);
    await screen.findByText("Austin Tempo Runners");
    unmount();

    mockSocialFetch({ clubsGet: () => Response.json({ clubs: [] }) });
    render(<ClubsPanel viewerHandle="steady_runner" />);
    await screen.findByText(/No clubs match this filter yet/i);
  });
});

describe("CommunityOptInCard, ReportSheet, and DmPreferencesCard", () => {
  const optInProps = (overrides = {}) => ({
    tribe: "sweet" as const, onTribeChange: vi.fn(), getSessionEpoch: () => 0, onMinorLocked: vi.fn(),
    onClearAccessError: vi.fn(), onJoined: vi.fn(), onRefetchAccount: vi.fn(async () => {}), ...overrides,
  });

  it("idle opt-in form and under-18 lock trigger: renders form and invokes onMinorLocked", () => {
    const onMinorLocked = vi.fn();
    render(<CommunityOptInCard {...optInProps({ onMinorLocked })} />);
    expect(screen.getByRole("heading", { name: "Join JADOS Community" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Date of birth (18+ check)"), { target: { value: "2015-01-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Join JADOS Community" }));
    expect(onMinorLocked).toHaveBeenCalledTimes(1);
  });

  it("reason selection form and submitted confirmation: renders safety reasons and posts report", async () => {
    mockSocialFetch({
      reportsPost: () => Response.json({
        report: { id: "rep-confirm-1", targetKind: "post", targetId: SAMPLE_POST.id, reason: "unsafe_diet_advice", detail: "", status: "open", createdAt: "2026-12-12T12:00:00.000Z" },
        duplicate: false,
      }, { status: 201 }),
    });
    render(<ReportSheet target={REPORT_TARGET} onClose={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "Report content" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Report reason" })).toBeTruthy();
    expect(screen.getByLabelText("Details (optional)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    await screen.findByText("Report received for safety review.");
  });

  it("collapsed disclosure: stays closed without fetching until opened", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(<DmPreferencesCard />);
    const trigger = screen.getByRole("button", { name: "Messaging safety" });
    expect(trigger.className).toContain("btn-md");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("expanded and saved preferences: loads from GET and persists via PUT /api/social/dm-preferences", async () => {
    const putBodies: Record<string, unknown>[] = [];
    mockSocialFetch({
      dmPrefsGet: () => Response.json({ preferences: { allowDmsFrom: "none", dailyCap: 20, cooldownSeconds: 30, updatedAt: null } }),
      dmPrefsPut: (body) => { putBodies.push(body); return Response.json({ preferences: { ...body, updatedAt: "2026-12-12T12:00:00.000Z" } }); },
    });
    render(<DmPreferencesCard defaultOpen />);
    await screen.findByRole("group", { name: "Direct message opt-in" });
    fireEvent.click(screen.getByRole("button", { name: "Mutual followers" }));
    // The name of a step in our plan says nothing to a member.
    expect(screen.getByTestId("dm-preferences-card").textContent).not.toMatch(/07|cap\b|cooldown/i);
    fireEvent.change(screen.getByLabelText("Messages a day (1–100)"), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText("Seconds between (5–3600)"), { target: { value: "60" } });
    fireEvent.click(screen.getByRole("button", { name: "Save messaging settings" }));
    await screen.findByText("Messaging safety preferences saved.");
    expect(putBodies[0]).toEqual({ allowDmsFrom: "mutuals", dailyCap: 10, cooldownSeconds: 60 });
  });

  it("messaging settings that could not be loaded: offers a retry and no form that would save the defaults", async () => {
    let up = false;
    mockSocialFetch({
      dmPrefsGet: () => up
        ? Response.json({ preferences: { allowDmsFrom: "mutuals", dailyCap: 5, cooldownSeconds: 90, updatedAt: "2026-12-12T12:00:00.000Z" } })
        : Response.json({ error: "social_unavailable" }, { status: 503 }),
    });
    render(<DmPreferencesCard defaultOpen />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByRole("button", { name: "Save messaging settings" })).toBeNull();
    up = true;
    fireEvent.click(retry);
    expect(((await screen.findByLabelText("Messages a day (1–100)")) as HTMLInputElement).value).toBe("5");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("CommunityWorkspace ClubsPanel, Train share link, ReportSheet, and S10 revocation", () => {
  it("switches to Clubs & Challenges, joins club, submits report, links to /train, and clears cleanly on 403 revocation", async () => {
    const reportBodies: Record<string, unknown>[] = [];
    let revoke = false;
    mockSocialFetch({
      clubsGet: () => Response.json({ clubs: [SAMPLE_CLUB] }),
      clubsPost: (body) => revoke
        ? Response.json({ error: "social_opt_in_required", message: "JADOS community requires an active social opt-in." }, { status: 403 })
        : Response.json(body.action === "join_club" ? { club: { ...SAMPLE_CLUB, joined: true, memberCount: 6, viewerRole: "member" } } : { ok: true }),
      reportsPost: (body) => {
        reportBodies.push(body);
        return Response.json({
          report: { id: "rep-1", targetKind: body.targetKind, targetId: body.targetId, reason: body.reason, detail: body.detail ?? "", status: "open", createdAt: "2026-12-12T12:00:00.000Z" },
          duplicate: false,
        }, { status: 201 });
      },
    }, { me: ACTIVE_ME, posts: [SAMPLE_POST] });

    render(<CommunityWorkspace />);
    await screen.findByText(SAMPLE_POST.caption);
    const trainLink = screen.getByRole("link", { name: /1-to-1 activity shares on Train/i });
    expect(trainLink.getAttribute("href")).toBe("/train");
    expect(trainLink.className).toContain("btn-md");

    fireEvent.click(screen.getByRole("button", { name: "Clubs & Challenges" }));
    await screen.findByText("Austin Tempo Runners");
    fireEvent.click(screen.getAllByRole("button", { name: "Join" })[0]);
    await screen.findByText(/6 members/);

    fireEvent.click(screen.getByRole("button", { name: "Report club Austin Tempo Runners" }));
    await screen.findByRole("dialog", { name: "Report content" });
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    await screen.findByText("Report received for safety review.");
    expect(reportBodies[0]).toMatchObject({ targetKind: "club", targetId: SAMPLE_CLUB.id, reason: "unsafe_diet_advice" });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    revoke = true;
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(screen.queryByTestId("clubs-panel")).toBeNull());
    expect(screen.getByTestId("private-learning-view")).toBeTruthy();
  });
});
