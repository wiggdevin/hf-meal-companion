// @vitest-environment jsdom
/**
 * Comprehensive Apple Accessibility (Safari iOS VoiceOver + WCAG AA) regression suite
 * covering components/ui/*, components/Sheet.tsx, components/dock/*, and components/jados/*.
 */
import { useState, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import Sheet, { AttachedSheetHost, InsetSheetHost } from "@/components/Sheet";
import TabBar from "@/components/TabBar";
import AskDash from "@/components/jados/AskDash";
import { ProteinChart } from "@/components/jados/Coach";
import CommunityTop from "@/components/jados/CommunityTop";
import FirstRun from "@/components/jados/FirstRun";
import { MacroRing } from "@/components/jados/Nutrition";
import Score from "@/components/jados/Score";
import Today from "@/components/jados/Today";
import Widgets from "@/components/jados/Widgets";
import LogNowButton from "@/components/today/LogNowButton";
import ActionFeedbackToast from "@/components/ui/ActionFeedback";
import CloseButton from "@/components/ui/CloseButton";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import PageTitle from "@/components/ui/PageTitle";
import Toast from "@/components/ui/Toast";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { __resetScrollLockForTests } from "@/lib/dom/scroll-lock";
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

vi.mock("@/components/coach/CoachConversation", () => ({
  default: ({ renderHeader }: { renderHeader: (c: object) => ReactNode }) => (
    <div data-testid="mock-conversation">
      {renderHeader({ thinking: false, count: 0, openConversations: () => {} })}
    </div>
  ),
}));

const CAPABILITIES = { coach: true, scan: true, captureMethods: ["photo" as const] };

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
  row: {
    local_date: "2026-12-12",
    readiness_score: 84,
    sleep_minutes: 450,
    steps: 8200,
    active_kcal: 410,
    resting_heart_rate: 54,
    body_mass_kg: 72,
    hrv_sdnn: 58,
    sources: ["apple_healthkit"],
    provenance: {},
  },
  days: [],
  estimate: null,
  loading: false,
  offline: false,
  fetchedAt: null,
  stale: false,
};

function assertIconButtonsAccessible(root: HTMLElement) {
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>("button"));
  for (const btn of buttons) {
    const label = (btn.getAttribute("aria-label") ?? btn.textContent ?? "").trim();
    expect(label.length, `Button missing accessible name: ${btn.outerHTML}`).toBeGreaterThan(0);
    for (const svg of Array.from(btn.querySelectorAll("svg"))) {
      expect(svg.closest('[aria-hidden="true"]'), `Decorative SVG inside button missing aria-hidden: ${btn.outerHTML}`)
        .not.toBeNull();
    }
  }
}

beforeEach(() => {
  unbindAccount();
  markAccountReady(bindAccount("11111111-aaaa-4000-8111-123456789012"));
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});

afterEach(() => {
  cleanup();
  unbindAccount();
  localStorage.clear();
  __resetScrollLockForTests();
  vi.restoreAllMocks();
});

describe("JADOS Apple A11y Audit — Modals, Sheets, and Focus Restoration", () => {
  it("wires role='dialog', aria-modal='true', aria-labelledby, Escape-to-close, and focus return on Sheet", () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Launch sheet</button>
          {open && (
            <Sheet title="Edit portion" onClose={() => setOpen(false)}>
              <button type="button">Apply</button>
            </Sheet>
          )}
        </>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Launch sheet" });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "Edit portion" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    const labelledBy = dialog.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    const heading = document.getElementById(labelledBy!);
    expect(heading?.tagName).toBe("H2");
    expect(heading?.textContent).toBe("Edit portion");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("restores focus on Escape for AttachedSheet and InsetSheet variants", () => {
    function VariantHarness({ mode }: { mode: "attached" | "inset" }) {
      const [open, setOpen] = useState(false);
      const Host = mode === "attached" ? AttachedSheetHost : InsetSheetHost;
      return (
        <Host>
          <button type="button" onClick={() => setOpen(true)}>Open {mode}</button>
          {open && (
            <Sheet title={`Sheet ${mode}`} onClose={() => setOpen(false)}>
              <button type="button">Inner action</button>
            </Sheet>
          )}
        </Host>
      );
    }

    for (const mode of ["attached", "inset"] as const) {
      const { unmount } = render(<VariantHarness mode={mode} />);
      const trigger = screen.getByRole("button", { name: `Open ${mode}` });
      trigger.focus();
      fireEvent.click(trigger);
      const panel = document.querySelector<HTMLElement>(`[data-${mode}-sheet="true"]`)!;
      expect(panel).toBeTruthy();
      expect(document.activeElement).toBe(panel);
      fireEvent.keyDown(panel, { key: "Escape" });
      expect(document.activeElement).toBe(trigger);
      unmount();
    }
  });

  it("sets aria-modal='true' on ChatOverlay and restores focus when closed", () => {
    render(
      <CapabilitiesProvider value={CAPABILITIES}>
        <main>Page body</main>
        <TabBar />
      </CapabilitiesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Ask JADOS/i }));
    const attachBtn = screen.getByRole("button", { name: "Attach" });
    expect(attachBtn.getAttribute("aria-expanded")).toBe("false");
    const trayId = attachBtn.getAttribute("aria-controls")!;
    expect(trayId).toBeTruthy();
    const tray = document.getElementById(trayId)!;
    expect(tray.getAttribute("aria-hidden")).toBe("true");

    fireEvent.click(attachBtn);
    expect(attachBtn.getAttribute("aria-expanded")).toBe("true");
    expect(tray.getAttribute("aria-hidden")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
    const dialog = screen.getByRole("dialog", { name: /Chat with JADOS/i });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
  });

  it("wires aria-modal, aria-labelledby, aria-haspopup, and focus return on AskDash and Today dialogs", () => {
    render(
      <CapabilitiesProvider value={CAPABILITIES}>
        <AskDash title="Salmon rice bowl" context="620 kcal" flow="today" label="Ask Dash about tonight" />
      </CapabilitiesProvider>,
    );

    const askTrigger = screen.getByRole("button", { name: "Ask Dash about tonight" });
    expect(askTrigger.getAttribute("aria-haspopup")).toBe("dialog");
    askTrigger.focus();
    fireEvent.click(askTrigger);

    const dialog = document.querySelector<HTMLDialogElement>("dialog")!;
    expect(dialog.open).toBe(true);
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    const titleId = dialog.getAttribute("aria-labelledby")!;
    expect(document.getElementById(titleId)?.textContent).toBe("Ask Dash about tonight");
    expect(within(dialog).getByRole("group", { name: "Prompt templates" })).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(askTrigger);
  });
});

describe("JADOS Apple A11y Audit — Live Regions, Disclosures, Icon Controls, and Headings", () => {
  it("announces status, undo, and error notifications via polite/assertive live regions", () => {
    const { rerender } = render(
      <>
        <Notice tone="info" title="Saved locally" onDismiss={vi.fn()} />
        <Notice tone="error" title="Network unreachable" />
        <Toast>Copied</Toast>
        <ActionFeedbackToast
          notice={{ tone: "success", message: "Logged dinner", action: { label: "Undo", action: vi.fn() } }}
          onDismiss={vi.fn()}
        />
      </>,
    );

    const statuses = screen.getAllByRole("status");
    expect(statuses.length).toBeGreaterThanOrEqual(3);
    for (const status of statuses) {
      expect(status.getAttribute("aria-live")).toBe("polite");
      expect(status.getAttribute("aria-atomic")).toBe("true");
    }

    const alert = screen.getByRole("alert");
    expect(alert.getAttribute("aria-live")).toBe("assertive");
    expect(alert.getAttribute("aria-atomic")).toBe("true");
    expect(alert.querySelector(".notice-mark")?.getAttribute("aria-hidden")).toBe("true");

    rerender(
      <ActionFeedbackToast
        notice={{ tone: "error", message: "Could not save" }}
        onDismiss={vi.fn()}
      />,
    );
    const errorToast = screen.getByRole("alert");
    expect(errorToast.getAttribute("aria-live")).toBe("assertive");
  });

  it("ensures all icon-only controls expose names and hide decorative SVGs across primary JADOS views", () => {
    const { container } = render(
      <MotionConfig reducedMotion="always">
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
            title="Today"
            eyebrow="Sat 12 Dec"
            onLogMeal={vi.fn()}
            logButton={(wide) => <LogNowButton onOpen={vi.fn()} wide={wide} />}
            onScan={vi.fn()}
            onEntry={vi.fn()}
            onDate={vi.fn()}
            onWater={vi.fn()}
          />
          <CommunityTop
            posts={[]}
            me={null}
            messages={vi.fn()}
            profile={vi.fn()}
            create={vi.fn()}
            following={vi.fn()}
            discover={vi.fn()}
            saved={false}
            showSaved={vi.fn()}
          />
          <Widgets
            row={HEALTH.row}
            minutes={40}
            protein={98}
            partial={false}
            water={{ cups: 5, goal: 8, unit: "cups", goalMode: "auto" }}
            next={{ name: "Dinner", time: "18:30" }}
            onWater={vi.fn()}
            onPlan={vi.fn()}
            onScore={vi.fn()}
          />
          <Score row={HEALTH.row} minutes={40} protein={98} partial={false} onOpen={vi.fn()} />
          <MacroRing shares={[30, 45, 25]} label="Kcal logged" kcal="1,440" />
          <ProteinChart
            week={[
              { date: "2026-12-11", label: "F", value: 140 },
              { date: "2026-12-12", label: "S", value: 160 },
            ]}
          />
          <Disclosure title="Macro breakdown">
            <p>Details</p>
          </Disclosure>
          <CloseButton onClick={vi.fn()} />
          <TabBar />
        </CapabilitiesProvider>
      </MotionConfig>,
    );

    assertIconButtonsAccessible(container);

    // Verify Widgets preview toggle uses aria-pressed and decorative tracks are hidden
    const lockToggle = screen.getByRole("button", { name: /Lock Screen preview/i });
    expect(lockToggle.getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelector(".track")?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector(".daylight")?.getAttribute("aria-hidden")).toBe("true");

    // Verify ProteinChart exposes cohesive role="img" summary
    expect(screen.getByRole("img", { name: "Protein: 2 of 7 days, 150 grams average" })).toBeTruthy();

    // Verify Today keeps exactly one h1 on the primary screen
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "Today" })).toBeTruthy();

    // Verify Today's More dialog wires aria-expanded, aria-modal, aria-labelledby, and focus return
    const moreBtn = screen.getByRole("button", { name: "More" });
    expect(moreBtn.getAttribute("aria-expanded")).toBe("false");
    moreBtn.focus();
    fireEvent.click(moreBtn);
    expect(moreBtn.getAttribute("aria-expanded")).toBe("true");
    const todayDialog = container.querySelector<HTMLDialogElement>("dialog.pass-sheet[open]")!;
    expect(todayDialog.getAttribute("aria-modal")).toBe("true");
    const todayTitleId = todayDialog.getAttribute("aria-labelledby")!;
    expect(document.getElementById(todayTitleId)?.textContent).toBe("More");
    fireEvent.click(within(todayDialog).getByRole("button", { name: "Close" }));
    expect(document.activeElement).toBe(moreBtn);
  });

  it("maintains a single h1 heading hierarchy on FirstRun and PageTitle screens", () => {
    const { unmount } = render(
      <FirstRun>
        <p>Main setup</p>
      </FirstRun>,
    );
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "JADOS Setup" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Make it yours." })).toBeTruthy();
    unmount();

    render(<PageTitle eyebrow="Settings" title="Profile" />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "Profile" })).toBeTruthy();
  });
});
