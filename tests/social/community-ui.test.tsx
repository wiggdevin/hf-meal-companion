// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import ProfilePanel from "@/components/social/ProfilePanel";
import PostComposerSheet from "@/components/social/PostComposerSheet";
import CommentsSheet from "@/components/social/CommentsSheet";
import MessagesSheet from "@/components/social/MessagesSheet";
import TribeSelector from "@/components/Onboarding/TribeSelector";
import { persistTribeBestEffort, readStashedTribePreference, stashTribePreference } from "@/components/social/tribe-preference";
import { getSocialFeed, getSocialMe } from "@/components/social/social-client";
import { ACCOUNT_HEADER, accountHandle, markAccountReady } from "@/lib/device/account";
import { JADAS_QUALITY_GATE_MESSAGE, type SocialCircle } from "@/lib/social/types";
import { makeAuthor, makeMe as baseMe, makePost, mockSocialFetch, setupSocialUi, UI_USER_1 } from "./_ui-harness";

const CIRCLES: SocialCircle[] = [
  { id: "c-la", slug: "la-lunches", name: "Healthy Lunches in LA", tribe: null, city: "Los Angeles", description: "LA spots & macro finds", joined: true },
  { id: "c-u8", slug: "under-8-meals", name: "Under $8 Meals", tribe: null, city: null, description: "Budget protein bowls", joined: false },
];

const SAMPLE_POST = makePost({
  id: "post-1", kind: "photo", caption: "Protein cinnamon yogurt bowl under $7",
  mediaUrl: "https://example.invalid/bowl.jpg", mimeType: "image/jpeg", tribe: "sweet",
  tags: ["under-8", "high-protein"], mealCostCents: 685, spectrumScore: 92, likeCount: 5, commentCount: 2, saveCount: 3,
  recipePayload: { title: "Cinnamon Yogurt Bowl", kcal: 420, proteinG: 36, carbsG: 44, fatG: 9 },
  author: makeAuthor({
    publicProfileId: "prof-2", handle: "sweet_chef", displayName: "Jordan", bio: "Oats & fruit bowls", tribe: "sweet", followerCount: 12, followingCount: 4,
    badges: [
      { metric: "weight_milestone", label: "Weight milestone", displayValue: "Lost 16 lbs since March", windowLabel: "since March", asOf: "2026-12-10" },
      { metric: "avg_meal_cost", label: "Est. avg meal cost", displayValue: "$7.42 / meal", windowLabel: "30d", asOf: "2026-12-10" },
      { metric: "active_streak", label: "Active streak", displayValue: "15-day active streak", windowLabel: "15d", asOf: "2026-12-10" },
    ],
  }),
});

const SALTY_POST = {
  ...SAMPLE_POST, id: "post-2", tribe: "salty" as const, caption: "Crispy chicken rice bowl with chili lime",
  author: { ...SAMPLE_POST.author, publicProfileId: "prof-3", handle: "salt_prep", displayName: "Taylor", tribe: "salty" as const, badges: [] },
};

const SAVEABLE_RECIPE_POST = {
  ...SAMPLE_POST, id: "post-recipe-1", kind: "recipe" as const, caption: "Grilled chicken & white rice prep",
  recipePayload: {
    title: "Chicken Rice Bowl", kcal: 400, proteinG: 44, carbsG: 50, fatG: 3,
    ingredients: [{ name: "Chicken, breast, raw", grams: 170 }, { name: "Rice, white, long-grain, cooked", grams: 180 }],
  },
};

const makeMe = (overrides = {}) => baseMe({
  badges: [{ metric: "weight_milestone", label: "Weight milestone", displayValue: "Lost 16 lbs since March", windowLabel: "since March", asOf: "2026-12-10" }],
  ...overrides,
});
const mockRoutes = (handlers = {}) => mockSocialFetch(handlers, { me: makeMe(), posts: [SAMPLE_POST, SALTY_POST], circles: CIRCLES });
const nonMember = () => Response.json(makeMe({ adultVerified: false, hasProfile: false, socialOptedIn: false, profile: null }));
const fillJoinStepper = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Join the community" }));
  fireEvent.change(await screen.findByLabelText("Date of birth (18+ check)"), { target: { value: "1991-04-12" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.change(screen.getByLabelText("Handle"), { target: { value: "return_chef" } });
  fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Return Chef" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.click(screen.getByRole("button", { name: "Join JADOS Community" }));
};
const leaveViaWorkspace = () => {
  fireEvent.click(screen.getByRole("button", { name: "Profile & Flex Chips" }));
  fireEvent.click(screen.getByRole("button", { name: "Leave the community" }));
  fireEvent.click(screen.getByRole("button", { name: "Leave now" }));
};

setupSocialUi(UI_USER_1);

describe("CommunityWorkspace", () => {
  it("renders Tribe Sweet/Salty badges, Flex Chips, and filters on the feed", async () => {
    const fetchSpy = mockRoutes();
    render(<CommunityWorkspace />);
    await screen.findByText(SAMPLE_POST.caption);
    for (const text of ["@sweet_chef", "@salt_prep", "Salt", "Lost 16 lbs since March", "$7.42 / meal", "15-day active streak"]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(screen.getAllByText("Sugar").length).toBeGreaterThanOrEqual(2);
    fireEvent.click(screen.getByRole("button", { name: "Salty (Salt)" }));
    await waitFor(() => expect(fetchSpy.mock.calls.some(([u]) => String(u).includes("/api/social/feed") && String(u).includes("filter=salty"))).toBe(true));
  });

  it("shows the 18+ opt-in gate before opt-in and locks cleanly when under 18", async () => {
    mockRoutes({ profileGet: nonMember });
    render(<CommunityWorkspace />);
    const joinHero = await screen.findByRole("button", { name: "Join the community" });
    expect(screen.getByText(/18\+ only · Food, Fitness & Health · Swimwear OK · Zero Shaming/)).toBeTruthy();
    fireEvent.click(joinHero);
    fireEvent.change(await screen.findByLabelText("Date of birth (18+ check)"), { target: { value: "2014-05-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("Private planning stays active — JADOS Community requires 18+.");
  });

  it("disables Save Recipe without ingredients, surfaces interact errors in an alert banner, and paginates Load more cleanly", async () => {
    const fetchSpy = mockRoutes({
      feedGet: (url: string) => {
        const parsed = new URL(url, "http://localhost");
        if (parsed.searchParams.get("filter") === "salty") return Response.json({ items: [SALTY_POST], nextCursor: null });
        if (parsed.searchParams.get("cursor") === "page-2-cursor") return Response.json({ items: [SAMPLE_POST, SALTY_POST], nextCursor: null });
        return Response.json({ items: [SAMPLE_POST, SAVEABLE_RECIPE_POST], nextCursor: "page-2-cursor" });
      },
      interactPost: (_url: string, body: Record<string, unknown>) =>
        body.action === "save_recipe"
          ? Response.json({ error: "recipe_policy_blocked", message: "Ingredient conflicts with your Avoid list." }, { status: 422 })
          : Response.json({ ok: true }),
    });

    render(<CommunityWorkspace />);
    await screen.findByText(SAVEABLE_RECIPE_POST.caption);
    expect((screen.getByRole("button", { name: "Save recipe unavailable: missing verified ingredients" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Verified ingredients required to save to Recipes.")).toBeTruthy();

    const enabledSave = screen.getByRole("button", { name: "Save recipe (3)" }) as HTMLButtonElement;
    expect(enabledSave.disabled).toBe(false);
    fireEvent.click(enabledSave);
    expect((await screen.findByRole("alert")).textContent).toContain("Ingredient conflicts with your Avoid list.");
    expect(screen.getByRole("button", { name: "Save recipe (3)" }).getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByText(SALTY_POST.caption);
    expect(screen.getAllByText(SAMPLE_POST.caption)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Salty (Salt)" }));
    await waitFor(() => expect(screen.queryByText(SAVEABLE_RECIPE_POST.caption)).toBeNull());
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes("cursor=page-2-cursor"))).toBe(true);
  });
});

describe("ProfilePanel", () => {
  it("editing: keeps all opt-in Flex Chips OFF by default and supports Sweet/Salty selection", () => {
    mockRoutes();
    render(<ProfilePanel me={makeMe()} circles={CIRCLES} onSaved={vi.fn()} onCircleToggled={vi.fn()} />);
    const switches = screen.getAllByRole("switch");
    expect(switches).toHaveLength(3);
    for (const toggle of switches) expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("button", { name: "Just A Dash Of Sugar" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("flex chips opted in: toggles badges on with preview and saves consents", async () => {
    const onSaved = vi.fn();
    const fetchSpy = mockRoutes({
      profilePut: (body: Record<string, unknown>) => Response.json(makeMe({
        consents: { weight_milestone: Boolean((body.consents as Record<string, boolean>)?.weight_milestone), avg_meal_cost: false, active_streak: false },
      })),
    });
    render(<ProfilePanel me={makeMe()} circles={CIRCLES} onSaved={onSaved} onCircleToggled={vi.fn()} />);
    const weightSwitch = screen.getByRole("switch", { name: "Share Weight trend" });
    fireEvent.click(weightSwitch);
    expect(weightSwitch.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Lost 16 lbs since March")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const saveCall = fetchSpy.mock.calls.find(([u, init]) => String(u) === "/api/social/profile" && init?.method === "PUT");
    expect(JSON.parse(String(saveCall?.[1]?.body ?? "{}")).consents.weight_milestone).toBe(true);
  });

  it("does not offer the weight badge when a health answer turns it off", () => {
    mockRoutes({});
    render(<ProfilePanel me={makeMe({ weightBadgeOff: true })} circles={CIRCLES} onSaved={vi.fn()} onCircleToggled={vi.fn()} />);
    expect(screen.getAllByRole("switch").map((s) => s.getAttribute("aria-label"))).toEqual(["Share Est. avg meal cost", "Share Active streak"]);
    cleanup();
    // It was on before the answer, so it can still be switched off, and not on again.
    render(<ProfilePanel me={makeMe({ weightBadgeOff: true, consents: { weight_milestone: true, avg_meal_cost: false, active_streak: false } })}
      circles={CIRCLES} onSaved={vi.fn()} onCircleToggled={vi.fn()} />);
    expect(screen.getByText("Your health answers turn this badge off. Nobody sees it.")).toBeTruthy();
    const weight = screen.getByRole("switch", { name: "Share Weight trend" }) as HTMLButtonElement;
    fireEvent.click(weight);
    expect([weight.getAttribute("aria-checked"), weight.disabled]).toEqual(["false", true]);
  });

  it("flex chips: a save from a screen that still shows a chip on does not switch it on again", async () => {
    const off = { weight_milestone: false, avg_meal_cost: false, active_streak: false };
    const fetchSpy = mockRoutes({ profilePut: () => Response.json(makeMe({ consents: off })) });
    const onSaved = vi.fn();
    render(<ProfilePanel me={makeMe({ consents: { ...off, weight_milestone: true } })} circles={CIRCLES} onSaved={onSaved} onCircleToggled={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("City (optional)"), { target: { value: "Oslo" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const sent = () => fetchSpy.mock.calls.filter(([u, init]) => String(u) === "/api/social/profile" && init?.method === "PUT")
      .map(([, init]) => JSON.parse(String(init?.body)).consents);
    expect(sent()).toEqual([{ avg_meal_cost: false, active_streak: false }]);
    const weightSwitch = screen.getByRole("switch", { name: "Share Weight trend" });
    expect(weightSwitch.getAttribute("aria-checked")).toBe("false");
    // Off and on again here is a choice made here, so it is sent, even where the screen already said on.
    for (let i = 0; i < 3; i++) fireEvent.click(weightSwitch);
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    // Locked while saving, so the note after the save never covers a tap it did not send.
    expect((weightSwitch as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect(sent()).toHaveLength(2));
    await waitFor(() => expect((weightSwitch as HTMLButtonElement).disabled).toBe(false));
    expect(sent()[1]).toEqual({ weight_milestone: true, avg_meal_cost: false, active_streak: false });
  });
});

describe("PostComposerSheet", () => {
  it("idle: renders Tribe Sweet/Salty chips, file/selfie media options, and caption", () => {
    render(<PostComposerSheet onClose={vi.fn()} onPublished={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "New JADOS post" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sugar · Sweet" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Salt · Salty" })).toBeTruthy();
    expect(screen.getByLabelText("Caption")).toBeTruthy();
  });

  it("quality gate error: displays JADOS standard refusal on HTTP 422 without clearing draft", async () => {
    mockRoutes({ postsPost: () => Response.json({ error: "jadas_quality_gate", message: JADAS_QUALITY_GATE_MESSAGE }, { status: 422 }) });
    render(<PostComposerSheet onClose={vi.fn()} onPublished={vi.fn()} />);
    const caption = screen.getByLabelText("Caption") as HTMLTextAreaElement;
    fireEvent.change(caption, { target: { value: "Draft needing rephrase" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish post" }));
    expect((await screen.findByRole("alert")).textContent).toContain(JADAS_QUALITY_GATE_MESSAGE);
    expect(caption.value).toBe("Draft needing rephrase");
  });

  it("requires structured ingredients with positive grams for recipe posts and supports + Add / Remove rows", async () => {
    const submitted: Record<string, unknown>[] = [];
    mockRoutes({ postsPost: (body: Record<string, unknown>) => { submitted.push(body); return Response.json({ post: SAVEABLE_RECIPE_POST }); } });
    const onPublished = vi.fn();
    render(<PostComposerSheet onClose={vi.fn()} onPublished={onPublished} />);
    fireEvent.click(screen.getByRole("button", { name: "Recipe" }));
    const submitBtn = screen.getByRole("button", { name: "Publish post" }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Caption"), { target: { value: "Chicken & rice prep" } });
    fireEvent.change(screen.getByLabelText("Recipe title"), { target: { value: "Chicken Rice Bowl" } });
    fireEvent.change(screen.getByLabelText("Ingredient 1"), { target: { value: "Chicken, breast, raw" } });
    expect(submitBtn.disabled).toBe(true);
    fireEvent.change(screen.getAllByLabelText("Grams")[0], { target: { value: "170" } });
    expect(submitBtn.disabled).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "+ Add ingredient" }));
    expect(screen.getByLabelText("Ingredient 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove ingredient 2" }));
    expect(screen.queryByLabelText("Ingredient 2")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "+ Add ingredient" }));
    fireEvent.change(screen.getByLabelText("Ingredient 2"), { target: { value: "Rice, white, long-grain, cooked" } });
    fireEvent.change(screen.getAllByLabelText("Grams")[1], { target: { value: "180" } });
    fireEvent.click(submitBtn);
    await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
    expect(submitted[0]).toMatchObject({
      kind: "recipe",
      recipePayload: { title: "Chicken Rice Bowl", ingredients: [{ name: "Chicken, breast, raw", grams: 170 }, { name: "Rice, white, long-grain, cooked", grams: 180 }] },
    });
  });

  it("strips MediaRecorder codec params and computes elapsed video duration from startedAtRef", async () => {
    const uploadRequests: Record<string, unknown>[] = [];
    const postBodies: Record<string, unknown>[] = [];
    mockRoutes({
      uploadUrlPost: (body: Record<string, unknown>) => {
        uploadRequests.push(body);
        return Response.json({ bucket: "social-media", path: "prof-1/selfie.webm", signedUrl: "https://signed.local/upload/selfie.webm", token: null });
      },
      postsPost: (body: Record<string, unknown>) => { postBodies.push(body); return Response.json({ post: SAMPLE_POST }); },
    });
    const origFetch = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).startsWith("https://signed.local/upload/") ? new Response(null, { status: 200 }) : origFetch(input, init)));

    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })) } });
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:selfie-preview") });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });

    let nowMs = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => nowMs);
    const origCreate = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, "createElement").mockImplementation(((tag: string, opts?: ElementCreationOptions) => {
      const el = origCreate(tag, opts);
      if (tag.toLowerCase() === "video") {
        Object.defineProperty(el, "src", { configurable: true, set() { queueMicrotask(() => (el as HTMLVideoElement).onerror?.(new Event("error") as unknown as string)); } });
      }
      return el;
    }) as typeof document.createElement);
    class MockMediaRecorder {
      mimeType = "video/webm;codecs=vp8,opus"; state = "inactive";
      ondataavailable: ((ev: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null;
      start() { this.state = "recording"; }
      stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["vid"], { type: this.mimeType }) }); this.onstop?.(); }
    }
    vi.stubGlobal("MediaRecorder", MockMediaRecorder);

    const onPublished = vi.fn();
    render(<PostComposerSheet onClose={vi.fn()} onPublished={onPublished} />);
    fireEvent.click(screen.getByRole("button", { name: "Record selfie video" }));
    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    await screen.findByRole("button", { name: "Stop" });
    nowMs += 4000;
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    nowSpy.mockRestore();
    await screen.findByRole("button", { name: "Remove media" });
    fireEvent.change(screen.getByLabelText("Caption"), { target: { value: "Post-workout protein shake check-in" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish post" }));
    await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
    createSpy.mockRestore();

    expect(uploadRequests[0]).toMatchObject({ mimeType: "video/webm", durationSec: 4 });
    expect(postBodies[0]).toMatchObject({ kind: "video", mimeType: "video/webm", durationSec: 4 });
  });
});

describe("CommentsSheet & MessagesSheet", () => {
  it("CommentsSheet loaded and quality gate error: renders comments and preserves draft on 422", async () => {
    mockRoutes({
      commentsGet: () => Response.json({
        items: [{
          id: "c-existing", postId: "post-1", body: "Looks delicious!", spectrumScore: 91, createdAt: "2026-12-12T10:01:00.000Z",
          author: { publicProfileId: "prof-2", handle: "sweet_chef", displayName: "Jordan", tribe: "sweet" },
        }],
      }),
      commentsPost: () => Response.json({ error: "jadas_quality_gate", message: JADAS_QUALITY_GATE_MESSAGE }, { status: 422 }),
    });
    render(<CommentsSheet post={SAMPLE_POST} onClose={vi.fn()} onCommentAdded={vi.fn()} />);
    await screen.findByText("Looks delicious!");
    const input = screen.getByLabelText("Add a supportive comment") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "Mean draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Post comment" }));
    expect((await screen.findByRole("alert")).textContent).toContain(JADAS_QUALITY_GATE_MESSAGE);
    expect(input.value).toBe("Mean draft");
  });

  it("MessagesSheet loaded and quality gate error: pre-populates shared post and preserves draft on 422", async () => {
    mockRoutes({ messagesPost: () => Response.json({ error: "jadas_quality_gate", message: JADAS_QUALITY_GATE_MESSAGE }, { status: 422 }) });
    render(<MessagesSheet initialSharedPost={SAMPLE_POST} initialRecipient={SAMPLE_POST.author} onClose={vi.fn()} />);
    await screen.findByRole("dialog", { name: "Direct messages" });
    const input = screen.getByLabelText("Message") as HTMLTextAreaElement;
    expect(input.value).toContain("Check out this post:");
    fireEvent.change(input, { target: { value: "DM draft to tweak" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect((await screen.findByRole("alert")).textContent).toContain(JADAS_QUALITY_GATE_MESSAGE);
    expect(input.value).toBe("DM draft to tweak");
  });
});

describe("accountFetch compliance & navigation", () => {
  it("sends x-smc-account header on social-client calls via accountFetch", async () => {
    const fetchSpy = mockRoutes();
    await getSocialMe();
    await getSocialFeed({ filter: "sweet", city: "LA" });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchSpy.mock.calls) expect(new Headers(init?.headers).get(ACCOUNT_HEADER)).toBe(UI_USER_1);
  });

  it("renders the TribeSelector choices", () => {
    const onChange = vi.fn();
    render(<TribeSelector value="sweet" onChange={onChange} />);
    fireEvent.click(within(screen.getByRole("group", { name: "JADOS Tribe" })).getByRole("button", { name: "Just A Dash Of Salt · Salty" }));
    expect(onChange).toHaveBeenCalledWith("salty");
  });

  it("stashes tribe locally when unprofiled and syncs best-effort via PUT when adult opted in", async () => {
    stashTribePreference("salty");
    expect(readStashedTribePreference()).toBe("salty");
    const putBodies: Array<Record<string, unknown>> = [];
    mockRoutes({ profileGet: nonMember, profilePut: (body: Record<string, unknown>) => { putBodies.push(body); return Response.json(makeMe()); } });
    await persistTribeBestEffort("sweet");
    expect(readStashedTribePreference()).toBe("sweet");
    expect(putBodies).toHaveLength(0);

    mockRoutes({ profilePut: (body: Record<string, unknown>) => { putBodies.push(body); return Response.json(makeMe()); } });
    await persistTribeBestEffort("salty");
    expect(putBodies).toEqual([expect.objectContaining({ tribe: "salty" })]);
    expect(readStashedTribePreference()).toBeNull();
  });
});

describe("JF-013: Leave the community UI", () => {
  it("JF-013j: ProfilePanel shows a quiet confirm step before DELETE and supports cancel", async () => {
    const onLeft = vi.fn();
    const fetchSpy = mockRoutes();
    render(<ProfilePanel me={makeMe()} circles={CIRCLES} onSaved={vi.fn()} onCircleToggled={vi.fn()} onLeft={onLeft} />);
    const trigger = screen.getByRole("button", { name: "Leave the community" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(/Other members stop seeing your profile and posts now/i)).toBeNull();

    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Other members stop seeing your profile and posts now. Nothing is deleted, and you can come back any time.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(onLeft).not.toHaveBeenCalled();

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Leave now" }));
    await waitFor(() => expect(onLeft).toHaveBeenCalledTimes(1));
    const delCall = fetchSpy.mock.calls.find(([u, init]) => String(u) === "/api/social/profile" && init?.method === "DELETE");
    expect(new Headers(delCall?.[1]?.headers).get(ACCOUNT_HEADER)).toBe(UI_USER_1);
  });

  it("JF-013k: leaving via CommunityWorkspace clears community posts on screen and moves focus to the You left notice", async () => {
    mockRoutes();
    render(<CommunityWorkspace />);
    await screen.findByText(SAMPLE_POST.caption);
    leaveViaWorkspace();
    await waitFor(() => { expect(screen.queryByText(SAMPLE_POST.caption)).toBeNull(); expect(screen.queryByText(SALTY_POST.caption)).toBeNull(); });
    expect(screen.getByRole("heading", { name: "Join JADOS Community" })).toBeTruthy();
    const leftText = screen.getByText(/You left the community/i);
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(document.activeElement?.contains(leftText)).toBe(true);
  });

  it("JF-013l: failed DELETE uses neutral error wording and retrying Leave now finishes the exit", async () => {
    let attempts = 0;
    mockRoutes({
      profileDelete: () => {
        attempts += 1;
        return attempts === 1
          ? Response.json({ error: "social_unavailable", message: "Could not turn off community metric consents." }, { status: 503 })
          : Response.json({ ok: true, socialOptedIn: false, consents: { weight_milestone: false, avg_meal_cost: false, active_streak: false } });
      },
    });
    render(<CommunityWorkspace />);
    await screen.findByText(SAMPLE_POST.caption);
    leaveViaWorkspace();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not confirm that you left. Check again.");
    expect(alert.textContent).not.toContain("You are still in the community");

    fireEvent.click(screen.getByRole("button", { name: "Leave now" }));
    await waitFor(() => expect(screen.queryByText(SAMPLE_POST.caption)).toBeNull());
    expect(attempts).toBe(2);
    expect(screen.getByText(/You left the community/i)).toBeTruthy();
  });

  it.each([true, false])("JF-013m: exit control is reachable when GET returns no profile with socialOptedIn=true (adultVerified=%s)", async (adultVerified) => {
    mockRoutes({ profileGet: () => Response.json(makeMe({ adultVerified, hasProfile: false, socialOptedIn: true, profile: null, avatarUrl: null, badges: [] })) });
    render(<CommunityWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: "Leave the community" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave now" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Leave the community" })).toBeNull());
    expect(screen.getByText(/You left the community/i)).toBeTruthy();
  });

  it("JF-013n-ui: Leave is disabled while a profile save is pending and a late save response after leaving is ignored", async () => {
    let resolveSave!: (res: Response) => void;
    mockRoutes({ profilePut: () => new Promise<Response>((r) => { resolveSave = r; }) });
    render(<CommunityWorkspace />);
    await screen.findByText(SAMPLE_POST.caption);
    fireEvent.click(screen.getByRole("button", { name: "Profile & Flex Chips" }));
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    const leaveBtn = screen.getByRole("button", { name: "Leave the community" }) as HTMLButtonElement;
    expect(leaveBtn.disabled).toBe(true);
    resolveSave(Response.json(makeMe()));
    await waitFor(() => expect(leaveBtn.disabled).toBe(false));

    cleanup();
    let resolveLate!: (res: Response) => void;
    const onSavedSpy = vi.fn();
    mockSocialFetch({
      profilePut: () => { onSavedSpy(); return new Promise<Response>((r) => { resolveLate = r; }); },
      interactPost: () => Response.json({ error: "social_opt_in_required", message: "Opted out in another tab." }, { status: 403 }),
    }, { me: makeMe(), posts: [SAMPLE_POST], circles: CIRCLES });
    render(<CommunityWorkspace />);
    await screen.findByText(SAMPLE_POST.caption);
    fireEvent.click(screen.getByRole("button", { name: "Profile & Flex Chips" }));
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(onSavedSpy).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: /^Like/i }));
    await waitFor(() => expect(screen.queryByText(SAMPLE_POST.caption)).toBeNull());

    resolveLate(Response.json(makeMe()));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText(SAMPLE_POST.caption)).toBeNull();
    expect(screen.getByRole("heading", { name: "Join JADOS Community" })).toBeTruthy();
  });

  it("JF-013w-ui: a membership reply that started before Leave does not bring the member view back", async () => {
    let resolveLateGet!: (res: Response) => void;
    let gets = 0;
    mockRoutes({ profileGet: () => { gets += 1; return gets === 1 ? Response.json(makeMe()) : new Promise<Response>((r) => { resolveLateGet = r; }); } });
    render(<CommunityWorkspace />);
    await screen.findByText(SAMPLE_POST.caption);
    act(() => { markAccountReady(accountHandle()); });
    await waitFor(() => expect(gets).toBe(2));
    leaveViaWorkspace();
    await screen.findByRole("heading", { name: "Join JADOS Community" });
    await act(async () => { resolveLateGet(Response.json(makeMe())); await new Promise((r) => setTimeout(r, 30)); });
    expect(screen.getByRole("heading", { name: "Join JADOS Community" })).toBeTruthy();
    expect(screen.queryByText(SAMPLE_POST.caption)).toBeNull();
  });

  it("JF-013x-ui: a join still lands when an older membership reply arrives while it saves", async () => {
    let joined = false;
    let gets = 0;
    let resolveJoin!: () => void;
    const putSpy = vi.fn();
    mockRoutes({
      profileGet: () => { gets += 1; return Response.json(joined ? makeMe() : makeMe({ adultVerified: false, hasProfile: false, socialOptedIn: false, profile: null })); },
      profilePut: async () => { putSpy(); await new Promise<void>((r) => { resolveJoin = r; }); return Response.json(makeMe()); },
    });
    render(<CommunityWorkspace />);
    await fillJoinStepper();
    await waitFor(() => expect(putSpy).toHaveBeenCalledTimes(1));
    await act(async () => { markAccountReady(accountHandle()); await new Promise((r) => setTimeout(r, 30)); });
    expect(gets).toBe(2);
    joined = true;
    await act(async () => { resolveJoin(); });
    await screen.findByText(SAMPLE_POST.caption);
  });

  it("JF-013o-ui: Join form omits blank city and does not send empty bio on return", async () => {
    const putBodies: Array<Record<string, unknown>> = [];
    mockRoutes({ profileGet: nonMember, profilePut: (body: Record<string, unknown>) => { putBodies.push(body); return Response.json(makeMe()); } });
    render(<CommunityWorkspace />);
    await fillJoinStepper();
    await waitFor(() => expect(putBodies).toHaveLength(1));
    expect(Object.prototype.hasOwnProperty.call(putBodies[0], "city")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(putBodies[0], "bio")).toBe(false);
  });

  it("JF-013d-ui: failed Load more (503) preserves nextCursor and Try again retries the next page", async () => {
    const requestedUrls: string[] = [];
    let page2Calls = 0;
    mockRoutes({
      feedGet: (url: string) => {
        requestedUrls.push(url);
        if (url.includes("cursor=page-2-tok")) {
          page2Calls += 1;
          return page2Calls === 1
            ? Response.json({ error: "social_unavailable", message: "Could not verify community visibility." }, { status: 503 })
            : Response.json({ items: [SALTY_POST], nextCursor: null });
        }
        return Response.json({ items: [SAMPLE_POST], nextCursor: "page-2-tok" });
      },
    });
    render(<CommunityWorkspace />);
    await screen.findByText(SAMPLE_POST.caption);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Could not verify community visibility.");
    expect(screen.getByText(SAMPLE_POST.caption)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(SALTY_POST.caption);
    expect(screen.getByText(SAMPLE_POST.caption)).toBeTruthy();
    expect(requestedUrls.filter((u) => u.includes("cursor=page-2-tok"))).toHaveLength(2);
  });
});
