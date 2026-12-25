// @vitest-environment jsdom
import { useState, type ReactNode } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AnimatePresence, MotionConfig } from "motion/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Sheet, { AttachedSheetHost, InsetSheetHost } from "@/components/Sheet";
import TabBar from "@/components/TabBar";
import AskDash from "@/components/jados/AskDash";
import { ProteinChart } from "@/components/jados/Coach";
import CommunityTop from "@/components/jados/CommunityTop";
import DayRings from "@/components/jados/DayRings";
import Discover from "@/components/jados/Discover";
import FirstRun from "@/components/jados/FirstRun";
import Nutrition, { MacroRing } from "@/components/jados/Nutrition";
import Score from "@/components/jados/Score";
import Widgets from "@/components/jados/Widgets";
import WeekCard from "@/components/shopping/WeekCard";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import LogNowButton from "@/components/today/LogNowButton";
import ActionFeedbackToast from "@/components/ui/ActionFeedback";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import CloseButton from "@/components/ui/CloseButton";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import PageTitle from "@/components/ui/PageTitle";
import Toast from "@/components/ui/Toast";
import { clearCoachDockText } from "@/components/coach/use-dock-submit";
import { __resetScrollLockForTests } from "@/lib/dom/scroll-lock";
import type { SocialPostView } from "@/lib/social/types";
import type { ResolvedDay } from "@/lib/types";
import {
  BASE_DAY, BASE_HEALTH, BASE_LIVE, BASE_WATER, EMPTY_STORE, assertMinTarget, btn, expectAttrs, expectClasses,
  expectFocus, expectMatches, flushTick, hasHeading, hasRole, nameOf, readRepo, renderCaps, renderToday,
  setupAccount, stubDialog, tap, teardownUi, todayElement, withAppStyles, withCaps,
} from "./_harness";

vi.mock("next/navigation", async () => (await import("./_mocks")).mockNavigation());
vi.mock("next/link", async () => ({ default: (await import("./_mocks")).MockLink }));
vi.mock("@/lib/coach/speech-api", async () => (await import("./_mocks")).mockSpeechApi());
vi.mock("@/components/coach/CoachConversation", () => ({
  default: ({ renderHeader }: { renderHeader: (c: object) => ReactNode }) => (
    <div data-testid="mock-conversation">{renderHeader({ thinking: false, count: 0, openConversations: () => {} })}</div>
  ),
}));
const HEALTH = { ...BASE_HEALTH, row: {
  local_date: "2026-12-12", readiness_score: 84, sleep_minutes: 450, steps: 8200,
  active_kcal: 410, resting_heart_rate: 54, body_mass_kg: 72, hrv_sdnn: 58, sources: ["apple_healthkit"], provenance: {},
} };
const hasOnlyH1 = (name: string) => { expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1); hasHeading(1, name); };
const communityBase = () => ({
  posts: [], me: null, profile: vi.fn(), create: vi.fn(), following: vi.fn(), discover: vi.fn(), saved: false, showSaved: vi.fn(),
});
function installRealInertBlur(el: HTMLElement) {
  let value = el.hasAttribute("inert");
  Object.defineProperty(el, "inert", { configurable: true, get: () => value, set: (next: boolean) => {
    value = Boolean(next);
    if (!value) { el.removeAttribute("inert"); return; }
    el.setAttribute("inert", "");
    if (document.activeElement instanceof HTMLElement && el.contains(document.activeElement)) document.activeElement.blur();
  } });
}
function SheetHarness({ kind, onClose }: { kind: "modal" | "attached" | "inset"; onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  const sheet = open && (
    <Sheet key={kind} title={`Sheet ${kind}`} onClose={() => { onClose?.(); setOpen(false); }}>
      <button type="button">Apply</button>
    </Sheet>
  );
  const body = <><button type="button" onClick={() => setOpen(true)}>Launch {kind}</button>
    {kind === "inset" ? sheet : <AnimatePresence>{sheet}</AnimatePresence>}</>;
  return kind === "attached" ? <AttachedSheetHost>{body}</AttachedSheetHost>
    : kind === "inset" ? <InsetSheetHost>{body}</InsetSheetHost> : body;
}
beforeEach(() => { setupAccount(); stubDialog("async"); });
afterEach(() => { clearCoachDockText(); __resetScrollLockForTests(); teardownUi(); });

describe("JADOS Apple A11y — modals, sheets, and focus restoration", () => {
  it("restores focus and detaches keydown BEFORE inert blurs focus inside AnimatePresence", () => {
    const onCloseSpy = vi.fn(); render(<SheetHarness kind="modal" onClose={onCloseSpy} />);
    const trigger = btn("Launch modal"); trigger.focus(); fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Sheet modal" }); installRealInertBlur(dialog);
    expectAttrs(dialog, { "aria-modal": "true" });
    const h = document.getElementById(dialog.getAttribute("aria-labelledby")!);
    expect([h?.tagName, h?.textContent]).toEqual(["H2", "Sheet modal"]);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCloseSpy).toHaveBeenCalledTimes(1); expectFocus(trigger);
    expect(dialog.inert).toBe(true); expectAttrs(dialog, { "aria-hidden": "true" });
    fireEvent.keyDown(document, { key: "Escape" }); expect(onCloseSpy).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: "Tab" }); expectFocus(trigger);
  });
  it.each([
    ["attached", '[data-attached-sheet="true"]', true], ["inset", '[data-inset-sheet="true"]', false],
  ] as const)("restores focus on Escape for %s sheet", (kind, sel, checkInert) => {
    render(<SheetHarness kind={kind} />);
    const trigger = btn(`Launch ${kind}`); trigger.focus(); fireEvent.click(trigger);
    const panel = document.querySelector<HTMLElement>(sel)!;
    if (checkInert) installRealInertBlur(panel);
    expectFocus(panel); fireEvent.keyDown(panel, { key: "Escape" }); expectFocus(trigger);
    if (checkInert) { expect(panel.inert).toBe(true); expectAttrs(panel, { "aria-hidden": "true" }); }
  });
  it("keeps sibling dock composer accessible when ChatOverlay opens and restores focus on close", async () => {
    renderCaps(<><main data-testid="page-main">Page body</main><TabBar /></>);
    const ask = btn(/Ask JADOS/i); ask.focus(); fireEvent.click(ask);
    const attach = btn("Attach");
    const tray = document.getElementById(attach.getAttribute("aria-controls")!)!;
    expectAttrs(attach, { "aria-expanded": "false" }); expectAttrs(tray, { "aria-hidden": "true" });
    fireEvent.click(attach);
    expectAttrs(attach, { "aria-expanded": "true" }); expectAttrs(tray, { "aria-hidden": null });
    tap("Open chat");
    expectAttrs(screen.getByRole("dialog", { name: /Chat with JADOS/i }), { "aria-modal": null });
    expect(screen.getByTestId("page-main").closest("[inert]")).not.toBeNull();
    expect(screen.getByRole("navigation", { name: "Primary" }).closest("[inert]")).toBeNull();
    expect(screen.getByRole("searchbox", { name: /Ask JADOS/i }).closest("[inert]")).toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Chat with JADOS/i })).toBeNull());
    expect(screen.getByTestId("page-main").closest("[inert]")).toBeNull();
    expectFocus(btn(/Ask JADOS/i));
  });
  it("restores focus on normal AskDash close but does NOT yank focus on async handoff", async () => {
    renderCaps(<>
      <main><AskDash title="Salmon rice bowl" context="620 kcal" flow="today" label="Ask Dash about tonight" /></main><TabBar />
    </>);
    const trigger = btn("Ask Dash about tonight"); expectAttrs(trigger, { "aria-haspopup": "dialog" });
    trigger.focus(); fireEvent.click(trigger);
    const dialog = document.querySelector<HTMLDialogElement>("dialog")!;
    expect(dialog.open).toBe(true); expectAttrs(dialog, { "aria-modal": "true" });
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent).toBe("Ask Dash about tonight");
    expect(within(dialog).getByRole("group", { name: "Prompt templates" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(dialog.open).toBe(false); await flushTick(); expectFocus(trigger);
    fireEvent.click(trigger); fireEvent.click(within(dialog).getByRole("link", { name: /Send to Dash/i }));
    const composer = screen.getByRole("searchbox", { name: /Ask JADOS/i });
    composer.focus(); await flushTick(); expectFocus(composer);
    expect(document.activeElement).not.toBe(trigger);
  });
  it("does NOT yank focus back to More when Today hands off to #day-controls on async close", async () => {
    renderToday({ health: HEALTH }, <details id="day-controls"><summary>Day settings</summary></details>);
    const summary = document.querySelector<HTMLElement>("#day-controls summary")!;
    summary.scrollIntoView = vi.fn();
    document.querySelector<HTMLElement>("#day-controls")!.scrollIntoView = vi.fn();
    const more = btn("More"); more.focus(); fireEvent.click(more);
    fireEvent.click(within(document.querySelector<HTMLDialogElement>("dialog.pass-sheet[open]")!)
      .getByRole("button", { name: /Calendar and day settings/i }));
    expectFocus(summary); await flushTick(); expectFocus(summary);
  });
});

describe("JADOS Apple A11y — live regions, icon controls, headings, and PageTitle", () => {
  it("announces status, undo, and error notifications via polite/assertive live regions", () => {
    const { rerender } = render(<>
      <Notice tone="info" title="Saved locally" onDismiss={vi.fn()} />
      <Notice tone="error" title="Network unreachable" /><Toast>Copied</Toast>
      <ActionFeedbackToast
        notice={{ tone: "success", message: "Logged dinner", action: { label: "Undo", action: vi.fn() } }} onDismiss={vi.fn()} />
    </>);
    const statuses = screen.getAllByRole("status");
    expect(statuses.length).toBeGreaterThanOrEqual(3);
    for (const s of statuses) expectAttrs(s, { "aria-live": "polite", "aria-atomic": "true" });
    const alert = screen.getByRole("alert");
    expectAttrs(alert, { "aria-live": "assertive", "aria-atomic": "true" });
    expectAttrs(alert.querySelector(".notice-mark"), { "aria-hidden": "true" });
    rerender(<ActionFeedbackToast notice={{ tone: "error", message: "Could not save" }} onDismiss={vi.fn()} />);
    expectAttrs(screen.getByRole("alert"), { "aria-live": "assertive" });
  });
  it("exposes names and hides decorative SVGs across primary views, and manages More dialog", async () => {
    const { container } = render(<MotionConfig reducedMotion="always">{withCaps(<>
      {todayElement(undefined, { health: HEALTH })}
      <CommunityTop {...communityBase()} messages={vi.fn()} />
      <Widgets row={HEALTH.row} sleep={300} minutes={40} protein={98} partial={false} water={BASE_WATER}
        next={{ name: "Dinner", time: "18:30" }} onWater={vi.fn()} onPlan={vi.fn()} onScore={vi.fn()} />
      <Score row={HEALTH.row} sleep={300} minutes={40} protein={98} partial={false} onOpen={vi.fn()} />
      <MacroRing shares={[30, 45, 25]} label="Kcal logged" kcal="1,440" />
      <ProteinChart week={[{ date: "2026-12-11", label: "F", value: 140 }, { date: "2026-12-12", label: "S", value: 160 }]} />
      <Disclosure title="Macro breakdown"><p>Details</p></Disclosure><CloseButton onClick={vi.fn()} /><TabBar />
    </>)}</MotionConfig>);
    for (const b of container.querySelectorAll<HTMLButtonElement>("button")) {
      expect(nameOf(b).length, `Button missing name: ${b.outerHTML}`).toBeGreaterThan(0);
      for (const svg of b.querySelectorAll("svg")) expect(svg.closest('[aria-hidden="true"]'), b.outerHTML).not.toBeNull();
    }
    expectAttrs(btn(/Lock Screen preview/i), { "aria-pressed": "false" });
    expectAttrs(container.querySelector(".track"), { "aria-hidden": "true" });
    expectAttrs(container.querySelector(".daylight"), { "aria-hidden": "true" });
    const todayRoot = within(container.querySelector<HTMLElement>(".today-surface")!);
    hasRole("img", "Protein: 2 of 7 days, 150 grams average"); hasOnlyH1("Today");
    expect(todayRoot.getByRole("link", { name: "Profile" })).toBeTruthy();
    expect(todayRoot.getByRole("group", { name: "Nutrition range" })).toBeTruthy();
    for (const name of ["Log Salmon rice bowl", "Ask Dash about tonight", "Log what you ate"]) {
      expect(todayRoot.getByRole("button", { name })).toBeTruthy();
    }
    const more = btn("More"); expectAttrs(more, { "aria-expanded": "false", "aria-haspopup": "dialog" });
    more.focus(); fireEvent.click(more); expectAttrs(more, { "aria-expanded": "true" });
    const dialog = container.querySelector<HTMLDialogElement>("dialog.pass-sheet[open]")!;
    expectAttrs(dialog, { "aria-modal": "true" });
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent).toBe("More");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await flushTick(); expectFocus(more);
  });
  it("PageTitle renders single visible h1 with eyebrow and supports in-place back navigation", () => {
    const { unmount } = render(<PageTitle eyebrow="Settings" title="Profile" />);
    hasOnlyH1("Profile");
    const h1 = screen.getByRole("heading", { level: 1, name: "Profile" });
    expect([h1.className.includes("sr-only"), h1.previousElementSibling?.textContent]).toEqual([false, "Settings"]);
    expect(screen.queryByRole("link")).toBeNull(); unmount();
    const onClick = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(<PageTitle title="Sunday" back={{ href: "/", label: "Back to today", onClick }}
      trailing={<button type="button">Menu</button>} />);
    const link = screen.getByRole("link", { name: "Back to today" });
    expectAttrs(link, { href: "/" }); fireEvent.click(link);
    expect(onClick).toHaveBeenCalledTimes(1); hasRole("button", "Menu");
  });
});

describe("JADOS accessible names & reproduced control defects", () => {
  it("exposes names, >= 44 px targets, and Dash face (JB-007) on TabBar & composer", () => {
    const { container } = renderCaps(<TabBar />);
    hasRole("navigation", "Primary");
    const today = screen.getByRole("link", { name: "Today" });
    expectAttrs(today, { "aria-current": "page" }); expectClasses(today, "h-[52px]", "min-w-11");
    const assistant = container.querySelector("[data-dock-assistant]")!;
    expect(assistant.querySelector(".lucide-sparkles")).toBeNull();
    expect(assistant.querySelector(".dash-face")).not.toBeNull();
    tap(/Ask JADOS/i);
    for (const [role, name] of [["button", "Show all tabs"], ["search", /Ask JADOS/i], ["searchbox", /Ask JADOS/i]] as const) {
      hasRole(role, name);
    }
    expectClasses(btn("Attach"), "size-11"); tap("Attach");
    for (const name of ["Take a photo", "Upload a photo", "Weigh in", "Open chat"]) expectClasses(btn(name), "min-h-11");
  });
  it("exposes accessible names & single h1 on AskDash, Widgets, WeekCard, DayRings, and FirstRun", () => {
    renderCaps(<>
      <AskDash title="Salmon rice bowl" context="620 kcal" flow="today" />
      <Widgets row={null} sleep={null} minutes={30} protein={98} partial={false} next={{ name: "Dinner", time: "18:30" }}
        onWater={vi.fn()} onPlan={vi.fn()} onScore={vi.fn()} />
      <WeekCard total={10} left={6} storeName={null} art={[]} onStart={vi.fn()} onStore={vi.fn()} onAddFoods={vi.fn()} />
      <DayRings type="progress" items={[{ nutrient: "protein", value: 98, target: 160 }]} />
      <FirstRun><p>Setup body</p></FirstRun>
    </>);
    hasOnlyH1("JADOS Setup"); hasHeading(2, "Make it yours.");
    for (const name of ["Ask Dash", "Lock Screen preview", "Protein 98 / 160 g 61%"]) hasRole("button", name);
    expectAttrs(screen.getByRole("progressbar", { name: "In your cart" }), { "aria-valuetext": "4 of 10 in your cart" });
    tap("Get started"); hasRole("button", "Back"); hasRole("button", "Set my goal");
  });
  it("JB-008: CommunityTop exposes one Direct messages header button and omits it when gated", () => {
    const onMessages = vi.fn(); const base = communityBase();
    const { container, rerender } = render(<CommunityTop {...base} messages={onMessages} />);
    const head = container.querySelector<HTMLElement>(".head")!;
    const buttons = within(head).getAllByRole("button");
    expect(buttons).toHaveLength(1); expectAttrs(buttons[0], { "aria-label": "Direct messages" });
    expect(within(head).queryByRole("button", { name: "Community messages" })).toBeNull();
    expect(within(head).queryByRole("button", { name: "DMs" })).toBeNull();
    fireEvent.click(buttons[0]); expect(onMessages).toHaveBeenCalledTimes(1);
    rerender(<CommunityTop {...base} />);
    expect(within(container.querySelector<HTMLElement>(".head")!).queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByLabelText("JADOS")).toBeTruthy();
  });
  it("JB-010: MacroRing SVG carries role='img' so assistive tech announces its aria-label", () => {
    const { rerender } = render(<MacroRing shares={[27, 48, 25]} label="Kcal logged" kcal="1,440" />);
    hasRole("img", "Protein 27%, carbs 48%, fat 25%");
    rerender(<MacroRing shares={[]} label="Kcal logged" kcal="—" />); hasRole("img", "No macros logged");
  });
  it.each<[string, ResolvedDay, string, string]>([
    ["under target", BASE_DAY, "Calories left", "760"],
    ["over target", { ...BASE_DAY, consumed: { ...BASE_DAY.consumed, kcal: 2350.6 } }, "Calories over", "151"],
    ["no target", { ...BASE_DAY, targets: null, consumed: { ...BASE_DAY.consumed, kcal: 1440.4 } }, "Calories logged", "1,440"],
  ])("JB-010: Today formats calorie balance as whole numbers (%s)", (_label, day, caption, value) => {
    const balance = renderToday({ day }).container.querySelector(".balance")!;
    expect([balance.querySelector("small")?.textContent, balance.querySelector("div")?.textContent]).toEqual([caption, value]);
    expect(balance.textContent).not.toMatch(/\.\d{2}/);
  });
  it("JB-011: Discover masonry card button exposes dish title or caption in its accessible name", () => {
    const mk = (over: Record<string, unknown>) =>
      ({ mediaUrl: null, posterUrl: null, recipePayload: null, mealCostCents: null, ...over }) as unknown as SocialPostView;
    renderCaps(<Discover posts={[
      mk({ id: "p1", kind: "recipe", caption: "Quick dinner bowl", mealCostCents: 740,
        recipePayload: { title: "Salmon rice bowl" },
        author: { publicProfileId: "a1", handle: "chef_a", displayName: "Chef A", isFollowing: true } }),
      mk({ id: "p2", kind: "photo", caption: "Crispy tofu stir fry",
        author: { publicProfileId: "a2", handle: "chef_b", displayName: "Chef B", isFollowing: false } }),
    ]} />);
    for (const [name, detail] of [[/Salmon rice bowl/i, "$7.40"], [/Crispy tofu stir fry/i, "Chef B"]] as const) {
      const b = btn(name); expect(b.getAttribute("aria-label")).toContain(detail); expect(b.textContent).toContain(detail);
    }
  });
  it("JB-012: CommunityWorkspace feed filter uses role='group' over aria-pressed toggle chips", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.startsWith("/api/social/profile")) return Response.json({
        adultVerified: true, hasProfile: true, tribe: "sweet", socialOptedIn: true, avatarUrl: null,
        profile: { publicProfileId: "prof-1", handle: "me_jados", displayName: "Sam", bio: "",
          tribe: "sweet", city: "Los Angeles", followerCount: 1, followingCount: 1, badges: [] },
        consents: { weight_milestone: false, avg_meal_cost: false, active_streak: false }, badges: [],
      });
      return Response.json(url.startsWith("/api/social/circles") ? { circles: [] } : { items: [], nextCursor: null });
    }));
    try {
      const { container } = render(<CommunityWorkspace />);
      const group = await screen.findByRole("group", { name: "Feed filter" });
      expect(container.querySelector('#feed-filters [role="tablist"]')).toBeNull();
      expect(within(group).getAllByRole("button").map((b) => b.textContent))
        .toEqual(["For You", "Sweet (Sugar)", "Salty (Salt)", "Following"]);
      const forYou = within(group).getByRole("button", { name: "For You" });
      const salty = within(group).getByRole("button", { name: "Salty (Salt)" });
      expectAttrs(forYou, { "aria-pressed": "true" }); expectAttrs(salty, { "aria-pressed": "false" });
      fireEvent.click(salty);
      expectAttrs(salty, { "aria-pressed": "true" }); expectAttrs(forYou, { "aria-pressed": "false" });
    } finally { vi.unstubAllGlobals(); }
  });
});

describe("JADOS >= 44 px tap target tokens & JB-009", () => {
  it("keeps Button, CardFrame, Disclosure, LogNowButton, and CSS floors >= 44 px", () => {
    render(<>
      <Button variant="primary" size="md">Save</Button><Button variant="secondary" size="sm">Quiet</Button>
      <CardFrame title="Action card" onClick={vi.fn()} />
      <Disclosure title="Advanced targets" size="sm"><p>Body</p></Disclosure>
      <Disclosure title="Standard row" size="md"><p>Body</p></Disclosure><LogNowButton onOpen={vi.fn()} />
    </>);
    for (const [name, cls] of [
      ["Save", "btn-md"], ["Quiet", "btn-sm"], ["Action card", "min-h-11"],
      ["Advanced targets", "min-h-11"], ["Standard row", "min-h-12"], ["Log what you ate", "h-11"],
    ] as const) expectClasses(btn(name), cls);
    expectMatches(readRepo("app/globals.css"), [
      /\.btn\s*\{[\s\S]*?min-width:\s*44px;\s*min-height:\s*44px/, /\.btn-sm\s*\{[^}]*min-height:\s*44px/,
      /\.btn-sm\.btn-circle\s*\{[^}]*width:\s*44px;\s*height:\s*44px/, /\.btn-lg\s*\{[^}]*min-height:\s*52px/,
    ]);
    expect(readRepo("app/jados-kit.css")).toMatch(/\.jados a,\.jados button\{[^}]*min-width:44px;min-height:44px/);
    expect(readRepo("app/dash.css")).toMatch(/\.dash-picker button\s*\{[^}]*min-height:44px;\s*min-width:44px/);
  });
  it("JB-009: every button on the Nutrition card and the Community row keeps a 44 px floor", () => {
    withAppStyles(() => {
      const none = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
      const day = {
        date: "2026-12-12", dayType: "rest", isFloorDay: false, targets: none, consumed: none, slots: [], extras: [],
      } as unknown as ResolvedDay;
      const { container } = render(<>
        <div className="jados"><div className="kit"><Nutrition day={day} store={EMPTY_STORE} live={BASE_LIVE} /></div></div>
        <CommunityTop {...communityBase()} messages={vi.fn()} />
      </>);
      const controls = [...container.querySelectorAll(".nutrition button, .communityRow :is(a, button), .head button")];
      expect(controls.length).toBeGreaterThanOrEqual(8);
      expect(controls.slice(0, 3).map((c) => c.textContent)).toEqual(["Day", "Week", "Month"]);
      for (const control of controls) assertMinTarget(control);
    });
  });
});
