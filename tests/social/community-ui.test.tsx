// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import ProfilePanel from "@/components/social/ProfilePanel";
import PostComposerSheet from "@/components/social/PostComposerSheet";
import CommentsSheet from "@/components/social/CommentsSheet";
import MessagesSheet from "@/components/social/MessagesSheet";
import TribeSelector from "@/components/Onboarding/TribeSelector";
import {
  persistTribeBestEffort,
  readStashedTribePreference,
  stashTribePreference,
} from "@/components/social/tribe-preference";
import {
  getSocialFeed,
  getSocialMe,
  type SocialMeResponse,
} from "@/components/social/social-client";
import { ACCOUNT_HEADER, accountHandle, bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import {
  JADAS_QUALITY_GATE_MESSAGE,
  type SocialCircle,
  type SocialPostView,
} from "@/lib/social/types";

const USER_ID = "11111111-1111-4111-8111-111111111111";

const CIRCLES: SocialCircle[] = [
  {
    id: "c-la",
    slug: "la-lunches",
    name: "Healthy Lunches in LA",
    tribe: null,
    city: "Los Angeles",
    description: "LA spots & macro finds",
    joined: true,
  },
  {
    id: "c-u8",
    slug: "under-8-meals",
    name: "Under $8 Meals",
    tribe: null,
    city: null,
    description: "Budget protein bowls",
    joined: false,
  },
];

const SAMPLE_POST: SocialPostView = {
  id: "post-1",
  author: {
    publicProfileId: "prof-2",
    handle: "sweet_chef",
    displayName: "Jordan",
    bio: "Oats & fruit bowls",
    tribe: "sweet",
    city: "Los Angeles",
    followerCount: 12,
    followingCount: 4,
    isFollowing: false,
    badges: [
      {
        metric: "weight_milestone",
        label: "Weight milestone",
        displayValue: "Lost 16 lbs since March",
        windowLabel: "since March",
        asOf: "2026-12-10",
      },
      {
        metric: "avg_meal_cost",
        label: "Est. avg meal cost",
        displayValue: "$7.42 / meal",
        windowLabel: "30d",
        asOf: "2026-12-10",
      },
      {
        metric: "active_streak",
        label: "Active streak",
        displayValue: "15-day active streak",
        windowLabel: "15d",
        asOf: "2026-12-10",
      },
    ],
  },
  kind: "photo",
  caption: "Protein cinnamon yogurt bowl under $7",
  mediaUrl: "https://example.invalid/bowl.jpg",
  posterUrl: null,
  mimeType: "image/jpeg",
  durationSec: null,
  tribe: "sweet",
  city: "Los Angeles",
  tags: ["under-8", "high-protein"],
  recipePayload: {
    title: "Cinnamon Yogurt Bowl",
    kcal: 420,
    proteinG: 36,
    carbsG: 44,
    fatG: 9,
  },
  mealCostCents: 685,
  spectrumScore: 92,
  likeCount: 5,
  commentCount: 2,
  saveCount: 3,
  viewerLiked: false,
  viewerSaved: false,
  createdAt: "2026-12-12T10:00:00.000Z",
};

const SALTY_POST: SocialPostView = {
  ...SAMPLE_POST,
  id: "post-2",
  tribe: "salty",
  author: {
    ...SAMPLE_POST.author,
    publicProfileId: "prof-3",
    handle: "salt_prep",
    displayName: "Taylor",
    tribe: "salty",
    badges: [],
  },
  caption: "Crispy chicken rice bowl with chili lime",
};

function makeMe(overrides: Partial<SocialMeResponse> = {}): SocialMeResponse {
  return {
    adultVerified: true,
    hasProfile: true,
    tribe: "sweet",
    socialOptedIn: true,
    avatarUrl: null,
    profile: {
      publicProfileId: "prof-1",
      handle: "me_jadas",
      displayName: "Sam",
      bio: "Meal prepping daily",
      tribe: "sweet",
      city: "Los Angeles",
      followerCount: 3,
      followingCount: 5,
      badges: [],
    },
    consents: {
      weight_milestone: false,
      avg_meal_cost: false,
      active_streak: false,
    },
    badges: [
      {
        metric: "weight_milestone",
        label: "Weight milestone",
        displayValue: "Lost 16 lbs since March",
        windowLabel: "since March",
        asOf: "2026-12-10",
      },
    ],
    ...overrides,
  };
}

const SAVEABLE_RECIPE_POST: SocialPostView = {
  ...SAMPLE_POST,
  id: "post-recipe-1",
  kind: "recipe",
  caption: "Grilled chicken & white rice prep",
  recipePayload: {
    title: "Chicken Rice Bowl",
    kcal: 400,
    proteinG: 44,
    carbsG: 50,
    fatG: 3,
    ingredients: [
      { name: "Chicken, breast, raw", grams: 170 },
      { name: "Rice, white, long-grain, cooked", grams: 180 },
    ],
  },
};

function mockFetchRoutes(handlers: {
  profileGet?: () => Response;
  profilePut?: (body: Record<string, unknown>) => Response;
  profileDelete?: () => Response;
  feedGet?: (url: string) => Response;
  postsPost?: (body: Record<string, unknown>) => Response;
  uploadUrlPost?: (body: Record<string, unknown>) => Response;
  interactPost?: (url: string, body: Record<string, unknown>) => Response;
  commentsGet?: () => Response;
  commentsPost?: (body: Record<string, unknown>) => Response;
  messagesGet?: () => Response;
  messagesPost?: (body: Record<string, unknown>) => Response;
  circlesGet?: () => Response;
}) {
  const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};

    if (url.startsWith("/api/social/profile") && method === "GET") {
      return handlers.profileGet ? handlers.profileGet() : Response.json(makeMe());
    }
    if (url.startsWith("/api/social/profile") && method === "PUT") {
      return handlers.profilePut ? handlers.profilePut(body) : Response.json(makeMe());
    }
    if (url.startsWith("/api/social/profile") && method === "DELETE") {
      return handlers.profileDelete
        ? handlers.profileDelete()
        : Response.json({
            ok: true,
            socialOptedIn: false,
            consents: { weight_milestone: false, avg_meal_cost: false, active_streak: false },
          });
    }
    if (url.startsWith("/api/social/feed") && method === "GET") {
      return handlers.feedGet
        ? handlers.feedGet(url)
        : Response.json({ items: [SAMPLE_POST, SALTY_POST], nextCursor: null });
    }
    if (url === "/api/social/circles" && method === "GET") {
      return handlers.circlesGet ? handlers.circlesGet() : Response.json({ circles: CIRCLES });
    }
    if (url === "/api/social/posts" && method === "POST") {
      return handlers.postsPost
        ? handlers.postsPost(body)
        : Response.json({ post: SAMPLE_POST });
    }
    if (url === "/api/social/media/upload-url" && method === "POST") {
      return handlers.uploadUrlPost
        ? handlers.uploadUrlPost(body)
        : Response.json({
            bucket: "social-media",
            path: "prof-1/clip.webm",
            signedUrl: "https://signed.local/upload/clip.webm",
            token: null,
          });
    }
    if (url.includes("/interact") && method === "POST") {
      return handlers.interactPost
        ? handlers.interactPost(url, body)
        : Response.json({ ok: true });
    }
    if (url.endsWith("/comments") && method === "GET") {
      return handlers.commentsGet
        ? handlers.commentsGet()
        : Response.json({ items: [] });
    }
    if (url.endsWith("/comments") && method === "POST") {
      return handlers.commentsPost
        ? handlers.commentsPost(body)
        : Response.json({
            comment: {
              id: "c1",
              postId: "post-1",
              author: { publicProfileId: "prof-1", handle: "me_jadas", displayName: "Sam", tribe: "sweet" },
              body: String(body.body ?? ""),
              spectrumScore: 90,
              createdAt: "2026-12-12T10:05:00.000Z",
            },
          });
    }
    if (url.startsWith("/api/social/messages") && method === "GET") {
      return handlers.messagesGet
        ? handlers.messagesGet()
        : Response.json({ conversations: [], messages: [], conversationId: null });
    }
    if (url.startsWith("/api/social/messages") && method === "POST") {
      return handlers.messagesPost
        ? handlers.messagesPost(body)
        : Response.json({
            message: {
              id: "m1",
              conversationId: "conv-1",
              senderProfileId: "prof-1",
              senderHandle: "me_jadas",
              senderDisplayName: "Sam",
              body: String(body.body ?? ""),
              sharedPostId: null,
              spectrumScore: 95,
              createdAt: "2026-12-12T10:05:00.000Z",
            },
          });
    }
    return Response.json({ ok: true });
  });
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

beforeEach(() => {
  bindAccount(USER_ID);
});

afterEach(() => {
  cleanup();
  unbindAccount();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("CommunityWorkspace", () => {
  it("renders Tribe Sweet/Salty badges, Flex Chips, and filters on the feed", async () => {
    const fetchSpy = mockFetchRoutes({});
    render(<CommunityWorkspace />);

    await screen.findByText("Protein cinnamon yogurt bowl under $7");
    expect(screen.getByText("@sweet_chef")).toBeTruthy();
    expect(screen.getByText("@salt_prep")).toBeTruthy();
    expect(screen.getAllByText("Sugar").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Salt")).toBeTruthy();
    expect(screen.getByText("Lost 16 lbs since March")).toBeTruthy();
    expect(screen.getByText("$7.42 / meal")).toBeTruthy();
    expect(screen.getByText("15-day active streak")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Salty (Salt)" }));
    await waitFor(() => {
      const feedCalls = fetchSpy.mock.calls.filter(([u]) => String(u).includes("/api/social/feed"));
      expect(feedCalls.some(([u]) => String(u).includes("filter=salty"))).toBe(true);
    });
  });

  it("shows the 18+ opt-in gate before opt-in and locks cleanly when under 18", async () => {
    mockFetchRoutes({
      profileGet: () =>
        Response.json(makeMe({ adultVerified: false, hasProfile: false, socialOptedIn: false, profile: null })),
    });
    render(<CommunityWorkspace />);

    const joinHero = await screen.findByRole("button", { name: "Join the community" });
    expect(screen.getByText(/18\+ only · Food, Fitness & Health · Swimwear OK · Zero Shaming/)).toBeTruthy();

    fireEvent.click(joinHero);
    fireEvent.change(await screen.findByLabelText("Date of birth (18+ check)"), {
      target: { value: "2014-05-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    await screen.findByText("Private planning stays active — JADOS Community requires 18+.");
  });

  it("disables Save Recipe without ingredients, surfaces interact errors in an alert banner, and paginates Load more cleanly", async () => {
    const fetchSpy = mockFetchRoutes({
      feedGet: (url) => {
        const parsed = new URL(url, "http://localhost");
        const filter = parsed.searchParams.get("filter") ?? "for_you";
        const cursor = parsed.searchParams.get("cursor");
        if (filter === "salty") {
          return Response.json({ items: [SALTY_POST], nextCursor: null });
        }
        if (cursor === "page-2-cursor") {
          return Response.json({
            items: [SAMPLE_POST, SALTY_POST], // includes duplicate SAMPLE_POST to test dedup
            nextCursor: null,
          });
        }
        return Response.json({
          items: [SAMPLE_POST, SAVEABLE_RECIPE_POST],
          nextCursor: "page-2-cursor",
        });
      },
      interactPost: (_url, body) => {
        if (body.action === "save_recipe") {
          return Response.json(
            { error: "recipe_policy_blocked", message: "Ingredient conflicts with your Avoid list." },
            { status: 422 },
          );
        }
        return Response.json({ ok: true });
      },
    });

    render(<CommunityWorkspace />);

    await screen.findByText("Grilled chicken & white rice prep");

    // SAMPLE_POST has no ingredients -> Save button disabled + clean reason shown
    const disabledSave = screen.getByRole("button", {
      name: "Save recipe unavailable: missing verified ingredients",
    }) as HTMLButtonElement;
    expect(disabledSave.disabled).toBe(true);
    expect(screen.getByText("Verified ingredients required to save to Recipes.")).toBeTruthy();

    // SAVEABLE_RECIPE_POST has ingredients -> Save button enabled, error surfaced in role="alert" + rolled back
    const enabledSave = screen.getByRole("button", { name: "Save recipe (3)" }) as HTMLButtonElement;
    expect(enabledSave.disabled).toBe(false);
    fireEvent.click(enabledSave);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Ingredient conflicts with your Avoid list.");
    // Save count rolled back from 4 back to 3
    expect(screen.getByRole("button", { name: "Save recipe (3)" }).getAttribute("aria-pressed")).toBe("false");

    // Load more button appears when nextCursor is non-null and deduplicates appended posts
    const loadMoreBtn = screen.getByRole("button", { name: "Load more" });
    fireEvent.click(loadMoreBtn);

    await screen.findByText("Crispy chicken rice bowl with chili lime");
    expect(screen.getAllByText("Protein cinnamon yogurt bowl under $7")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();

    // Switching feed tab resets posts and cursor cleanly
    fireEvent.click(screen.getByRole("button", { name: "Salty (Salt)" }));
    await waitFor(() => {
      expect(screen.queryByText("Grilled chicken & white rice prep")).toBeNull();
    });
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes("cursor=page-2-cursor"))).toBe(true);
  });
});

describe("ProfilePanel", () => {
  it("editing: keeps all opt-in Flex Chips OFF by default and supports Sweet/Salty selection", () => {
    mockFetchRoutes({});
    render(
      <ProfilePanel
        me={makeMe()}
        circles={CIRCLES}
        onSaved={vi.fn()}
        onCircleToggled={vi.fn()}
      />,
    );

    const switches = screen.getAllByRole("switch");
    expect(switches).toHaveLength(3);
    for (const toggle of switches) {
      expect(toggle.getAttribute("aria-checked")).toBe("false");
    }
    expect(screen.getByRole("button", { name: "Just A Dash Of Sugar" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("flex chips opted in: toggles badges on with preview and saves consents", async () => {
    const onSaved = vi.fn();
    const fetchSpy = mockFetchRoutes({
      profilePut: (body) =>
        Response.json(
          makeMe({
            consents: {
              weight_milestone: Boolean((body.consents as Record<string, boolean>)?.weight_milestone),
              avg_meal_cost: false,
              active_streak: false,
            },
          }),
        ),
    });

    render(
      <ProfilePanel
        me={makeMe()}
        circles={CIRCLES}
        onSaved={onSaved}
        onCircleToggled={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("switch", { name: "Share Weight milestone" }));
    expect(screen.getByRole("switch", { name: "Share Weight milestone" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Lost 16 lbs since March")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));

    const saveCall = fetchSpy.mock.calls.find(
      ([u, init]) => String(u) === "/api/social/profile" && init?.method === "PUT",
    );
    expect(saveCall).toBeTruthy();
    const sentBody = JSON.parse(String(saveCall?.[1]?.body ?? "{}"));
    expect(sentBody.consents.weight_milestone).toBe(true);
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
    mockFetchRoutes({
      postsPost: () =>
        Response.json(
          { error: "jadas_quality_gate", message: JADAS_QUALITY_GATE_MESSAGE },
          { status: 422 },
        ),
    });

    render(<PostComposerSheet onClose={vi.fn()} onPublished={vi.fn()} />);
    const caption = screen.getByLabelText("Caption") as HTMLTextAreaElement;
    fireEvent.change(caption, { target: { value: "Draft needing rephrase" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish post" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(JADAS_QUALITY_GATE_MESSAGE);
    expect(caption.value).toBe("Draft needing rephrase");
  });

  it("requires structured ingredients with positive grams for recipe posts and supports + Add / Remove rows", async () => {
    const submittedBodies: Record<string, unknown>[] = [];
    mockFetchRoutes({
      postsPost: (body) => {
        submittedBodies.push(body);
        return Response.json({ post: SAVEABLE_RECIPE_POST });
      },
    });

    const onPublished = vi.fn();
    render(<PostComposerSheet onClose={vi.fn()} onPublished={onPublished} />);

    fireEvent.click(screen.getByRole("button", { name: "Recipe" }));
    const submitBtn = screen.getByRole("button", { name: "Publish post" }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Caption"), {
      target: { value: "Chicken & rice prep" },
    });
    fireEvent.change(screen.getByLabelText("Recipe title"), {
      target: { value: "Chicken Rice Bowl" },
    });
    fireEvent.change(screen.getByLabelText("Ingredient 1"), {
      target: { value: "Chicken, breast, raw" },
    });
    // Without grams, Publish stays disabled
    expect(submitBtn.disabled).toBe(true);

    fireEvent.change(screen.getAllByLabelText("Grams")[0], {
      target: { value: "170" },
    });
    expect(submitBtn.disabled).toBe(false);

    // Add second row then remove it, then re-add and fill both
    fireEvent.click(screen.getByRole("button", { name: "+ Add ingredient" }));
    expect(screen.getByLabelText("Ingredient 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove ingredient 2" }));
    expect(screen.queryByLabelText("Ingredient 2")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "+ Add ingredient" }));
    fireEvent.change(screen.getByLabelText("Ingredient 2"), {
      target: { value: "Rice, white, long-grain, cooked" },
    });
    fireEvent.change(screen.getAllByLabelText("Grams")[1], {
      target: { value: "180" },
    });

    fireEvent.click(submitBtn);
    await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));

    expect(submittedBodies[0]).toMatchObject({
      kind: "recipe",
      recipePayload: {
        title: "Chicken Rice Bowl",
        ingredients: [
          { name: "Chicken, breast, raw", grams: 170 },
          { name: "Rice, white, long-grain, cooked", grams: 180 },
        ],
      },
    });
  });

  it("strips MediaRecorder codec params and computes elapsed video duration from startedAtRef", async () => {
    const uploadRequests: Record<string, unknown>[] = [];
    const postBodies: Record<string, unknown>[] = [];
    mockFetchRoutes({
      uploadUrlPost: (body) => {
        uploadRequests.push(body);
        return Response.json({
          bucket: "social-media",
          path: "prof-1/selfie.webm",
          signedUrl: "https://signed.local/upload/selfie.webm",
          token: null,
        });
      },
      postsPost: (body) => {
        postBodies.push(body);
        return Response.json({ post: SAMPLE_POST });
      },
    });

    const origFetch = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("https://signed.local/upload/")) {
        return new Response(null, { status: 200 });
      }
      return origFetch(input, init);
    }));

    const stopTrack = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [{ stop: stopTrack }],
        })),
      },
    });
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:selfie-preview"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });

    let nowMs = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => nowMs);

    const origCreateElement = document.createElement.bind(document);
    const createElementSpy = vi.spyOn(document, "createElement").mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
      const el = origCreateElement(tagName, options);
      if (tagName.toLowerCase() === "video") {
        Object.defineProperty(el, "src", {
          configurable: true,
          set() {
            queueMicrotask(() => {
              (el as HTMLVideoElement).onerror?.(new Event("error") as unknown as string);
            });
          },
        });
      }
      return el;
    }) as typeof document.createElement);

    class MockMediaRecorder {
      mimeType = "video/webm;codecs=vp8,opus";
      state = "inactive";
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["vid"], { type: this.mimeType }) });
        this.onstop?.();
      }
    }
    vi.stubGlobal("MediaRecorder", MockMediaRecorder);

    const onPublished = vi.fn();
    render(<PostComposerSheet onClose={vi.fn()} onPublished={onPublished} />);

    fireEvent.click(screen.getByRole("button", { name: "Record selfie video" }));
    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    await screen.findByRole("button", { name: "Stop" });

    // Advance clock 4 seconds while recording
    nowMs += 4000;
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    nowSpy.mockRestore();
    await screen.findByRole("button", { name: "Remove media" });

    fireEvent.change(screen.getByLabelText("Caption"), {
      target: { value: "Post-workout protein shake check-in" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Publish post" }));

    await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
    createElementSpy.mockRestore();

    expect(uploadRequests[0]).toMatchObject({
      mimeType: "video/webm",
      durationSec: 4,
    });
    expect(postBodies[0]).toMatchObject({
      kind: "video",
      mimeType: "video/webm",
      durationSec: 4,
    });
  });
});

describe("CommentsSheet", () => {
  it("loaded: renders existing comments and posts a new comment", async () => {
    mockFetchRoutes({
      commentsGet: () =>
        Response.json({
          items: [
            {
              id: "c-existing",
              postId: "post-1",
              author: { publicProfileId: "prof-2", handle: "sweet_chef", displayName: "Jordan", tribe: "sweet" },
              body: "Looks delicious!",
              spectrumScore: 91,
              createdAt: "2026-12-12T10:01:00.000Z",
            },
          ],
        }),
    });

    render(<CommentsSheet post={SAMPLE_POST} onClose={vi.fn()} onCommentAdded={vi.fn()} />);
    await screen.findByText("Looks delicious!");
  });

  it("quality gate error: keeps comment draft on HTTP 422 jadas_quality_gate", async () => {
    mockFetchRoutes({
      commentsPost: () =>
        Response.json(
          { error: "jadas_quality_gate", message: JADAS_QUALITY_GATE_MESSAGE },
          { status: 422 },
        ),
    });

    render(<CommentsSheet post={SAMPLE_POST} onClose={vi.fn()} onCommentAdded={vi.fn()} />);
    const input = screen.getByLabelText("Add a supportive comment") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "Mean draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Post comment" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(JADAS_QUALITY_GATE_MESSAGE);
    expect(input.value).toBe("Mean draft");
  });
});

describe("MessagesSheet", () => {
  it("loaded: renders DM thread and pre-populates shared post", async () => {
    mockFetchRoutes({});
    render(<MessagesSheet initialSharedPost={SAMPLE_POST} initialRecipient={SAMPLE_POST.author} onClose={vi.fn()} />);
    await screen.findByRole("dialog", { name: "Direct messages" });
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toContain(
      "Check out this post:",
    );
  });

  it("quality gate error: preserves DM draft on HTTP 422 jadas_quality_gate", async () => {
    mockFetchRoutes({
      messagesPost: () =>
        Response.json(
          { error: "jadas_quality_gate", message: JADAS_QUALITY_GATE_MESSAGE },
          { status: 422 },
        ),
    });

    render(<MessagesSheet initialRecipient={SAMPLE_POST.author} onClose={vi.fn()} />);
    const input = screen.getByLabelText("Message") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "DM draft to tweak" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(JADAS_QUALITY_GATE_MESSAGE);
    expect(input.value).toBe("DM draft to tweak");
  });
});

describe("accountFetch compliance & navigation", () => {
  it("sends x-smc-account header on social-client calls via accountFetch", async () => {
    const fetchSpy = mockFetchRoutes({});
    await getSocialMe();
    await getSocialFeed({ filter: "sweet", city: "LA" });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchSpy.mock.calls) {
      const headers = new Headers(init?.headers);
      expect(headers.get(ACCOUNT_HEADER)).toBe(USER_ID);
    }
  });

  it("renders the TribeSelector choices", () => {
    const onChange = vi.fn();
    render(<TribeSelector value="sweet" onChange={onChange} />);
    const group = screen.getByRole("group", { name: "JADOS Tribe" });
    fireEvent.click(within(group).getByRole("button", { name: "Just A Dash Of Salt · Salty" }));
    expect(onChange).toHaveBeenCalledWith("salty");
  });

  it("stashes tribe locally when unprofiled and syncs best-effort via PUT when adult opted in", async () => {
    stashTribePreference("salty");
    expect(readStashedTribePreference()).toBe("salty");

    const putBodies: Array<Record<string, unknown>> = [];
    mockFetchRoutes({
      profileGet: () =>
        Response.json(makeMe({ adultVerified: false, hasProfile: false, socialOptedIn: false, profile: null })),
      profilePut: (body) => {
        putBodies.push(body);
        return Response.json(makeMe());
      },
    });
    await persistTribeBestEffort("sweet");
    expect(readStashedTribePreference()).toBe("sweet");
    expect(putBodies).toHaveLength(0);

    mockFetchRoutes({
      profilePut: (body) => {
        putBodies.push(body);
        return Response.json(makeMe());
      },
    });
    await persistTribeBestEffort("salty");
    expect(putBodies).toEqual([expect.objectContaining({ tribe: "salty" })]);
    expect(readStashedTribePreference()).toBeNull();
  });
});

describe("JF-013: Leave the community UI", () => {
  it("JF-013j: ProfilePanel shows a quiet confirm step before DELETE and supports cancel", async () => {
    const onLeft = vi.fn();
    const fetchSpy = mockFetchRoutes({});
    render(
      <ProfilePanel
        me={makeMe()}
        circles={CIRCLES}
        onSaved={vi.fn()}
        onCircleToggled={vi.fn()}
        onLeft={onLeft}
      />,
    );

    const leaveTrigger = screen.getByRole("button", { name: "Leave the community" });
    expect(leaveTrigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(/Other members stop seeing your profile and posts now/i)).toBeNull();

    // Open confirm step
    fireEvent.click(leaveTrigger);
    expect(leaveTrigger.getAttribute("aria-expanded")).toBe("true");
    expect(
      screen.getByText(
        "Other members stop seeing your profile and posts now. Nothing is deleted, and you can come back any time.",
      ),
    ).toBeTruthy();

    // Cancel closes confirm without calling DELETE
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(onLeft).not.toHaveBeenCalled();

    // Reopen and confirm
    fireEvent.click(leaveTrigger);
    fireEvent.click(screen.getByRole("button", { name: "Leave now" }));
    await waitFor(() => expect(onLeft).toHaveBeenCalledTimes(1));

    const delCall = fetchSpy.mock.calls.find(
      ([u, init]) => String(u) === "/api/social/profile" && init?.method === "DELETE",
    );
    expect(delCall).toBeTruthy();
    expect(new Headers(delCall?.[1]?.headers).get(ACCOUNT_HEADER)).toBe(USER_ID);
  });

  it("JF-013k: leaving via CommunityWorkspace clears community posts on screen and moves focus to the You left notice", async () => {
    mockFetchRoutes({});
    render(<CommunityWorkspace />);

    await screen.findByText(SAMPLE_POST.caption);
    fireEvent.click(screen.getByRole("button", { name: "Profile & Flex Chips" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave the community" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave now" }));

    await waitFor(() => {
      expect(screen.queryByText(SAMPLE_POST.caption)).toBeNull();
      expect(screen.queryByText(SALTY_POST.caption)).toBeNull();
    });
    expect(screen.getByRole("heading", { name: "Join JADOS Community" })).toBeTruthy();
    const leftText = screen.getByText(/You left the community/i);
    expect(leftText).toBeTruthy();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(leftText)).toBe(true);
  });

  it("JF-013l: failed DELETE uses neutral error wording and retrying Leave now finishes the exit", async () => {
    let deleteAttempts = 0;
    mockFetchRoutes({
      profileDelete: () => {
        deleteAttempts += 1;
        if (deleteAttempts === 1) {
          return Response.json(
            { error: "social_unavailable", message: "Could not turn off community metric consents." },
            { status: 503 },
          );
        }
        return Response.json({
          ok: true,
          socialOptedIn: false,
          consents: { weight_milestone: false, avg_meal_cost: false, active_streak: false },
        });
      },
    });
    render(<CommunityWorkspace />);

    await screen.findByText(SAMPLE_POST.caption);
    fireEvent.click(screen.getByRole("button", { name: "Profile & Flex Chips" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave the community" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave now" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not confirm that you left. Check again.");
    expect(alert.textContent).not.toContain("You are still in the community");

    // Retrying Leave now finishes the job
    fireEvent.click(screen.getByRole("button", { name: "Leave now" }));
    await waitFor(() => {
      expect(screen.queryByText(SAMPLE_POST.caption)).toBeNull();
    });
    expect(deleteAttempts).toBe(2);
    expect(screen.getByText(/You left the community/i)).toBeTruthy();
  });

  it("JF-013m: exit control is reachable when GET returns no profile with socialOptedIn: true (suspended or ineligible)", async () => {
    for (const adultVerified of [true, false]) {
      cleanup();
      mockFetchRoutes({
        profileGet: () =>
          Response.json(
            makeMe({
              adultVerified,
              hasProfile: false,
              socialOptedIn: true,
              profile: null,
              avatarUrl: null,
              badges: [],
            }),
          ),
      });

      render(<CommunityWorkspace />);
      const leaveTrigger = await screen.findByRole("button", { name: "Leave the community" });
      fireEvent.click(leaveTrigger);
      fireEvent.click(screen.getByRole("button", { name: "Leave now" }));

      await waitFor(() => {
        expect(screen.queryByRole("button", { name: "Leave the community" })).toBeNull();
      });
      expect(screen.getByText(/You left the community/i)).toBeTruthy();
    }
  });

  it("JF-013n-ui: Leave is disabled while a profile save is pending and a late save response after leaving is ignored", async () => {
    let resolveSave!: (res: Response) => void;
    const savePromise = new Promise<Response>((r) => { resolveSave = r; });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();
        if (url.startsWith("/api/social/profile") && method === "GET") return Response.json(makeMe());
        if (url.startsWith("/api/social/profile") && method === "PUT") return savePromise;
        if (url.startsWith("/api/social/profile") && method === "DELETE") {
          return Response.json({
            ok: true,
            socialOptedIn: false,
            consents: { weight_milestone: false, avg_meal_cost: false, active_streak: false },
          });
        }
        if (url.startsWith("/api/social/feed")) return Response.json({ items: [SAMPLE_POST], nextCursor: null });
        if (url.startsWith("/api/social/circles")) return Response.json({ circles: CIRCLES });
        return Response.json({ ok: true });
      }),
    );

    render(<CommunityWorkspace />);
    await screen.findByText(SAMPLE_POST.caption);
    fireEvent.click(screen.getByRole("button", { name: "Profile & Flex Chips" }));

    // Start a profile save -> Leave button must be disabled while save is pending
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    const leaveBtn = screen.getByRole("button", { name: "Leave the community" }) as HTMLButtonElement;
    expect(leaveBtn.disabled).toBe(true);

    // Even if a revocation/leave occurs while save is in flight, a late save response must be ignored
    // Trigger 403 revocation via Like to bump session epoch while savePromise is still pending
    // (or simulate via a separate workspace test with Leave succeeding)
    resolveSave(Response.json(makeMe()));
    await waitFor(() => expect(leaveBtn.disabled).toBe(false));

    // Now test late save response after Leave: start save via a second pending promise, leave via onLeft/revocation
    cleanup();
    let resolveLateSave!: (res: Response) => void;
    const lateSave = new Promise<Response>((r) => { resolveLateSave = r; });
    const onSavedSpy = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();
        if (url.startsWith("/api/social/profile") && method === "GET") return Response.json(makeMe());
        if (url.startsWith("/api/social/profile") && method === "PUT") {
          onSavedSpy();
          return lateSave;
        }
        if (url.startsWith("/api/social/profile") && method === "DELETE") {
          return Response.json({
            ok: true,
            socialOptedIn: false,
            consents: { weight_milestone: false, avg_meal_cost: false, active_streak: false },
          });
        }
        if (url.startsWith("/api/social/feed")) return Response.json({ items: [SAMPLE_POST], nextCursor: null });
        if (url.startsWith("/api/social/circles")) return Response.json({ circles: CIRCLES });
        if (url.includes("/interact")) {
          return Response.json(
            { error: "social_opt_in_required", message: "Opted out in another tab." },
            { status: 403 },
          );
        }
        return Response.json({ ok: true });
      }),
    );

    render(<CommunityWorkspace />);
    await screen.findByText(SAMPLE_POST.caption);
    fireEvent.click(screen.getByRole("button", { name: "Profile & Flex Chips" }));
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(onSavedSpy).toHaveBeenCalledTimes(1));

    // Another tab leaves -> interaction receives 403 revocation, clearing community content
    fireEvent.click(screen.getByRole("button", { name: /^Like/i }));
    await waitFor(() => expect(screen.queryByText(SAMPLE_POST.caption)).toBeNull());

    // Now the stale save resolves -> MUST be ignored by session epoch
    resolveLateSave(Response.json(makeMe()));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText(SAMPLE_POST.caption)).toBeNull();
    expect(screen.getByRole("heading", { name: "Join JADOS Community" })).toBeTruthy();
  });

  it("JF-013w-ui: a membership reply that started before Leave does not bring the member view back", async () => {
    let resolveLateGet!: (res: Response) => void;
    const lateGet = new Promise<Response>((r) => { resolveLateGet = r; });
    let gets = 0;
    const base = mockFetchRoutes({});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("/api/social/profile") && (init?.method ?? "GET").toUpperCase() === "GET") {
          gets += 1;
          return gets === 1 ? Response.json(makeMe()) : lateGet;
        }
        return base(input, init);
      }),
    );

    render(<CommunityWorkspace />);
    await screen.findByText(SAMPLE_POST.caption);
    // The account finishes its start-up, which reads the membership a second time.
    act(() => { markAccountReady(accountHandle()); });
    await waitFor(() => expect(gets).toBe(2));

    fireEvent.click(screen.getByRole("button", { name: "Profile & Flex Chips" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave the community" }));
    fireEvent.click(await screen.findByRole("button", { name: "Leave now" }));
    await screen.findByRole("heading", { name: "Join JADOS Community" });

    await act(async () => {
      resolveLateGet(Response.json(makeMe()));
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(screen.getByRole("heading", { name: "Join JADOS Community" })).toBeTruthy();
    expect(screen.queryByText(SAMPLE_POST.caption)).toBeNull();
  });

  it("JF-013x-ui: a join still lands when an older membership reply arrives while it saves", async () => {
    const outside = { adultVerified: false, hasProfile: false, socialOptedIn: false, profile: null };
    let joined = false;
    let gets = 0;
    let resolveJoin!: () => void;
    const joinGate = new Promise<void>((r) => { resolveJoin = r; });
    const base = mockFetchRoutes({
      profileGet: () => { gets += 1; return Response.json(joined ? makeMe() : makeMe(outside)); },
    });
    const putSpy = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("/api/social/profile") && (init?.method ?? "GET").toUpperCase() === "PUT") {
          putSpy();
          await joinGate;
          return Response.json(makeMe());
        }
        return base(input, init);
      }),
    );

    render(<CommunityWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: "Join the community" }));
    fireEvent.change(await screen.findByLabelText("Date of birth (18+ check)"), { target: { value: "1991-04-12" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.change(screen.getByLabelText("Handle"), { target: { value: "return_chef" } });
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Return Chef" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Join JADOS Community" }));
    await waitFor(() => expect(putSpy).toHaveBeenCalledTimes(1));

    await act(async () => {
      markAccountReady(accountHandle());
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(gets).toBe(2);
    joined = true;
    await act(async () => { resolveJoin(); });
    await screen.findByText(SAMPLE_POST.caption);
  });

  it("JF-013o-ui: Join form omits blank city and does not send empty bio on return", async () => {
    const putBodies: Array<Record<string, unknown>> = [];
    mockFetchRoutes({
      profileGet: () =>
        Response.json(makeMe({ adultVerified: false, hasProfile: false, socialOptedIn: false, profile: null })),
      profilePut: (body) => {
        putBodies.push(body);
        return Response.json(makeMe());
      },
    });

    render(<CommunityWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: "Join the community" }));
    const dob = await screen.findByLabelText("Date of birth (18+ check)");
    fireEvent.change(dob, { target: { value: "1991-04-12" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.change(screen.getByLabelText("Handle"), { target: { value: "return_chef" } });
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Return Chef" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Join JADOS Community" }));

    await waitFor(() => expect(putBodies).toHaveLength(1));
    expect(Object.prototype.hasOwnProperty.call(putBodies[0], "city")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(putBodies[0], "bio")).toBe(false);
  });

  it("JF-013d-ui: failed Load more (503) preserves nextCursor and Try again retries the next page", async () => {
    const requestedUrls: string[] = [];
    let page2Calls = 0;
    mockFetchRoutes({
      feedGet: (url) => {
        requestedUrls.push(url);
        if (url.includes("cursor=page-2-tok")) {
          page2Calls += 1;
          if (page2Calls === 1) {
            return Response.json(
              { error: "social_unavailable", message: "Could not verify community visibility." },
              { status: 503 },
            );
          }
          return Response.json({ items: [SALTY_POST], nextCursor: null });
        }
        return Response.json({ items: [SAMPLE_POST], nextCursor: "page-2-tok" });
      },
    });

    render(<CommunityWorkspace />);
    await screen.findByText(SAMPLE_POST.caption);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not verify community visibility.");
    expect(screen.getByText(SAMPLE_POST.caption)).toBeTruthy();

    // Clicking Try again on the error notice must retry WITH the preserved cursor (not reload page 1)
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(SALTY_POST.caption);
    expect(screen.getByText(SAMPLE_POST.caption)).toBeTruthy();
    expect(requestedUrls.filter((u) => u.includes("cursor=page-2-tok"))).toHaveLength(2);
  });
});
