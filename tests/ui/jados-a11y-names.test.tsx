// @vitest-environment jsdom
/**
 * Accessible names on primary JADOS controls (Wave 01 · Lane B / Gate 02 a11y fixes).
 * Covers TabBar/dock, Today, AskDash, Widgets, CartProgress, DayRings, FirstRun, CommunityTop,
 * verified fixes (JB-008, JB-010, JB-011, JB-012), and remaining `it.fails` reproduction (JB-007).
 */
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import TabBar from "@/components/TabBar";
import AskDash from "@/components/jados/AskDash";
import CartProgress from "@/components/jados/CartProgress";
import CommunityTop from "@/components/jados/CommunityTop";
import DayRings from "@/components/jados/DayRings";
import Discover from "@/components/jados/Discover";
import FirstRun from "@/components/jados/FirstRun";
import { MacroRing } from "@/components/jados/Nutrition";
import Today from "@/components/jados/Today";
import Widgets from "@/components/jados/Widgets";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import LogNowButton from "@/components/today/LogNowButton";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import type { SocialPostView } from "@/lib/social/types";
import type { ResolvedDay, Store } from "@/lib/types";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: ReactNode; href: string } & Record<string, unknown>) => {
    const { prefetch: _p, onNavigate: _n, ...dom } = rest;
    return <a href={href} {...dom}>{children}</a>;
  },
}));

vi.mock("@/lib/coach/speech-api", () => ({
  micAvailable: () => true,
  startListening: () => ({ stop: vi.fn(), abort: vi.fn() }),
}));

const DAY: ResolvedDay = {
  date: "2026-12-12",
  dayType: "training-10",
  isFloorDay: false,
  targets: { kcal: 2200, protein: 160, carbs: 240, fat: 65 },
  consumed: { kcal: 1440, protein: 98, carbs: 172, fat: 40 },
  slots: [
    {
      slot: "meal-1",
      time: "18:30",
      label: "Dinner",
      meal: {
        id: "meal-salmon",
        name: "Salmon rice bowl",
        slot: "meal-1",
        components: [],
        macros: { kcal: 620, protein: 42, carbs: 70, fat: 18 },
        prepMinutes: 20,
        tags: [],
      },
      components: [],
      macros: { kcal: 620, protein: 42, carbs: 70, fat: 18 },
      eaten: false,
    },
  ],
  extras: [],
  waterCups: 5,
};

const STORE = { days: {}, foods: [], settings: {} } as unknown as Store;
const LIVE = { accepted: null, recipeAccessEnabled: false, ruleReviewReady: true };
const HEALTH = {
  localDate: "2026-12-12",
  row: null,
  days: [],
  estimate: null,
  loading: false,
  offline: false,
  fetchedAt: null,
  stale: false,
};

const CAPABILITIES = { coach: true, scan: true, captureMethods: ["photo" as const] };

beforeEach(() => {
  unbindAccount();
  markAccountReady(bindAccount("11111111-aaaa-4000-8111-123456789012"));
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
});

afterEach(() => {
  cleanup();
  unbindAccount();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("JADOS accessible names on primary controls", () => {
  it("exposes accessible names on primary TabBar destinations and Dash composer controls", () => {
    render(
      <CapabilitiesProvider value={CAPABILITIES}>
        <TabBar />
      </CapabilitiesProvider>,
    );

    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(nav).toBeTruthy();
    expect(screen.getByRole("link", { name: "Today" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: /Ask JADOS/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Ask JADOS/i }));
    expect(screen.getByRole("button", { name: "Show all tabs" })).toBeTruthy();
    expect(screen.getByRole("search", { name: /Ask JADOS/i })).toBeTruthy();
    expect(screen.getByRole("searchbox", { name: /Ask JADOS/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Attach" })).toBeTruthy();
  });

  it("exposes accessible names on Today primary and secondary interactive controls", () => {
    render(
      <CapabilitiesProvider value={CAPABILITIES}>
        <Today
          day={DAY}
          store={STORE}
          live={LIVE}
          today="2026-12-12"
          minutes={1080}
          health={HEALTH}
          bodyEnabled={false}
          water={{ cups: 5, goal: 8, unit: "cups", goalMode: "auto" }}
          logButton={<LogNowButton onOpen={vi.fn()} />}
          onScan={vi.fn()}
          onEntry={vi.fn()}
          onDate={vi.fn()}
          onWater={vi.fn()}
        />
      </CapabilitiesProvider>,
    );

    expect(screen.getByRole("link", { name: "Profile" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open meal details" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Live widgets" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Log what you ate" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Scan" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cook" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Share" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open daily readiness and activity" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ask Dash about tonight" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open water controls" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Nutrition range" })).toBeTruthy();
  });

  it("exposes accessible names on AskDash, Widgets, CartProgress, DayRings, and FirstRun", () => {
    render(
      <CapabilitiesProvider value={CAPABILITIES}>
        <AskDash title="Salmon rice bowl" context="620 kcal" flow="today" />
        <Widgets row={null} minutes={30} protein={98} partial={false} next={{ name: "Dinner", time: "18:30" }}
          onWater={vi.fn()} onPlan={vi.fn()} onScore={vi.fn()} />
        <CartProgress total={10} done={4} />
        <DayRings type="progress" items={[{ nutrient: "protein", value: 98, target: 160 }]} />
        <FirstRun><p>Setup body</p></FirstRun>
      </CapabilitiesProvider>,
    );

    expect(screen.getByRole("button", { name: "Ask Dash" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Lock Screen preview" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "4 of 10 items collected" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Protein 98 / 160 g 61%" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Get started" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Get started" }));
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set my goal" })).toBeTruthy();
  });
});

describe("JADOS reproduced a11y & control defects", () => {
  it.fails("JB-007: AssistantField renders the chosen Dash companion face instead of a Sparkles icon at rest", () => {
    const { container } = render(
      <CapabilitiesProvider value={CAPABILITIES}>
        <TabBar />
      </CapabilitiesProvider>,
    );
    const assistant = container.querySelector("[data-dock-assistant]")!;
    expect(assistant.querySelector(".lucide-sparkles")).toBeNull();
    expect(assistant.querySelector(".dash-face")).not.toBeNull();
  });

  it("JB-008: CommunityTop exposes one Direct messages header button and omits it when messages are gated", () => {
    const onMessages = vi.fn();
    const { container, rerender } = render(
      <CommunityTop
        posts={[]}
        me={null}
        messages={onMessages}
        profile={vi.fn()}
        create={vi.fn()}
        following={vi.fn()}
        discover={vi.fn()}
        saved={false}
        showSaved={vi.fn()}
      />,
    );

    const head = container.querySelector<HTMLElement>(".head")!;
    const headButtons = within(head).getAllByRole("button");
    expect(headButtons).toHaveLength(1);
    expect(headButtons[0].getAttribute("aria-label")).toBe("Direct messages");
    expect(within(head).queryByRole("button", { name: "Community messages" })).toBeNull();
    expect(within(head).queryByRole("button", { name: "DMs" })).toBeNull();

    fireEvent.click(headButtons[0]);
    expect(onMessages).toHaveBeenCalledTimes(1);

    rerender(
      <CommunityTop
        posts={[]}
        me={null}
        profile={vi.fn()}
        create={vi.fn()}
        following={vi.fn()}
        discover={vi.fn()}
        saved={false}
        showSaved={vi.fn()}
      />,
    );
    expect(within(container.querySelector<HTMLElement>(".head")!).queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByLabelText("JADOS")).toBeTruthy();
  });

  it("JB-010: MacroRing SVG carries role='img' so assistive tech announces its aria-label", () => {
    const { rerender } = render(<MacroRing shares={[27, 48, 25]} label="Kcal logged" kcal="1,440" />);
    expect(screen.getByRole("img", { name: "Protein 27%, carbs 48%, fat 25%" })).toBeTruthy();

    rerender(<MacroRing shares={[]} label="Kcal logged" kcal="—" />);
    expect(screen.getByRole("img", { name: "No macros logged" })).toBeTruthy();
  });

  it("JB-010: Today formats calorie balance as whole numbers without .00 decimals", () => {
    const renderToday = (day: ResolvedDay) => render(
      <CapabilitiesProvider value={CAPABILITIES}>
        <Today
          day={day}
          store={STORE}
          live={LIVE}
          today="2026-12-12"
          minutes={1080}
          health={HEALTH}
          bodyEnabled={false}
          water={{ cups: 5, goal: 8, unit: "cups", goalMode: "auto" }}
          logButton={<LogNowButton onOpen={vi.fn()} />}
          onScan={vi.fn()}
          onEntry={vi.fn()}
          onDate={vi.fn()}
          onWater={vi.fn()}
        />
      </CapabilitiesProvider>,
    );

    const { container, unmount } = renderToday(DAY);
    const balance = container.querySelector(".balance")!;
    expect(balance.querySelector("small")?.textContent).toBe("Calories left");
    expect(balance.querySelector("div")?.textContent).toBe("760");
    expect(balance.textContent).not.toMatch(/\.\d{2}/);
    unmount();

    const overDay: ResolvedDay = {
      ...DAY,
      consumed: { ...DAY.consumed, kcal: 2350.6 },
    };
    const overRender = renderToday(overDay);
    const overBalance = overRender.container.querySelector(".balance")!;
    expect(overBalance.querySelector("small")?.textContent).toBe("Calories over");
    expect(overBalance.querySelector("div")?.textContent).toBe("151");
    overRender.unmount();

    const noTargetDay: ResolvedDay = {
      ...DAY,
      targets: null,
      consumed: { ...DAY.consumed, kcal: 1440.4 },
    };
    const loggedRender = renderToday(noTargetDay);
    const loggedBalance = loggedRender.container.querySelector(".balance")!;
    expect(loggedBalance.querySelector("small")?.textContent).toBe("Calories logged");
    expect(loggedBalance.querySelector("div")?.textContent).toBe("1,440");
  });

  it("JB-011: Discover masonry card button exposes dish title or caption in its accessible name", () => {
    const recipePost = {
      id: "post-1",
      kind: "recipe",
      caption: "Quick dinner bowl",
      mealCostCents: 740,
      mediaUrl: null,
      posterUrl: null,
      recipePayload: { title: "Salmon rice bowl" },
      author: { publicProfileId: "author-1", handle: "chef_a", displayName: "Chef A", isFollowing: true },
    } as unknown as SocialPostView;

    const captionPost = {
      id: "post-2",
      kind: "photo",
      caption: "Crispy tofu stir fry",
      mealCostCents: null,
      mediaUrl: null,
      posterUrl: null,
      recipePayload: null,
      author: { publicProfileId: "author-2", handle: "chef_b", displayName: "Chef B", isFollowing: false },
    } as unknown as SocialPostView;

    render(
      <CapabilitiesProvider value={CAPABILITIES}>
        <Discover posts={[recipePost, captionPost]} />
      </CapabilitiesProvider>,
    );

    const recipeBtn = screen.getByRole("button", { name: /Salmon rice bowl/i });
    expect(recipeBtn.getAttribute("aria-label")).toContain("$7.40");
    expect(recipeBtn.textContent).toContain("$7.40");

    const captionBtn = screen.getByRole("button", { name: /Crispy tofu stir fry/i });
    expect(captionBtn.getAttribute("aria-label")).toContain("Chef B");
    expect(captionBtn.textContent).toContain("Chef B");
  });

  it("JB-012: CommunityWorkspace feed filter uses role='group' over aria-pressed toggle chips", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/social/profile")) {
        return Response.json({
          adultVerified: true,
          hasProfile: true,
          tribe: "sweet",
          socialOptedIn: true,
          avatarUrl: null,
          profile: {
            publicProfileId: "prof-1",
            handle: "me_jados",
            displayName: "Sam",
            bio: "",
            tribe: "sweet",
            city: "Los Angeles",
            followerCount: 1,
            followingCount: 1,
            badges: [],
          },
          consents: { weight_milestone: false, avg_meal_cost: false, active_streak: false },
          badges: [],
        });
      }
      if (url.startsWith("/api/social/circles")) {
        return Response.json({ circles: [] });
      }
      return Response.json({ items: [], nextCursor: null });
    });
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const { container } = render(<CommunityWorkspace />);
      const group = await screen.findByRole("group", { name: "Feed filter" });
      const filtersRoot = container.querySelector("#feed-filters")!;
      expect(filtersRoot.querySelector('[role="tablist"]')).toBeNull();

      const buttons = within(group).getAllByRole("button");
      expect(buttons.map((b) => b.textContent)).toEqual([
        "For You",
        "Sweet (Sugar)",
        "Salty (Salt)",
        "Following",
      ]);
      expect(within(group).getByRole("button", { name: "For You" }).getAttribute("aria-pressed")).toBe("true");
      expect(within(group).getByRole("button", { name: "Salty (Salt)" }).getAttribute("aria-pressed")).toBe("false");

      fireEvent.click(within(group).getByRole("button", { name: "Salty (Salt)" }));
      expect(within(group).getByRole("button", { name: "Salty (Salt)" }).getAttribute("aria-pressed")).toBe("true");
      expect(within(group).getByRole("button", { name: "For You" }).getAttribute("aria-pressed")).toBe("false");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
