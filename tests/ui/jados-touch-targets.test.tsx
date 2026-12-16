// @vitest-environment jsdom
/**
 * Touch target >= 44 px contract via existing tokens and CSS rules (Wave 01 · Lane B).
 * Verifies Button, Disclosure, TabCapsule, AssistantField, LogNowButton, and JADOS CSS floors,
 * and the fixed JB-009, read from the cascade of a rendered control.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import TabBar from "@/components/TabBar";
import CommunityTop from "@/components/jados/CommunityTop";
import Nutrition from "@/components/jados/Nutrition";
import LogNowButton from "@/components/today/LogNowButton";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Disclosure from "@/components/ui/Disclosure";
import type { ResolvedDay, Store } from "@/lib/types";
import { installAppStyles, px } from "@/tests/helpers/app-styles";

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

const ROOT = process.cwd();

afterEach(() => {
  cleanup();
});

describe("JADOS >= 44 px tap target tokens", () => {
  it("keeps Button, CardFrame interactive cards, Disclosure toggles, and LogNowButton on >= 44 px tokens", () => {
    render(
      <>
        <Button variant="primary" size="md">Save</Button>
        <Button variant="secondary" size="sm">Quiet</Button>
        <CardFrame title="Action card" onClick={vi.fn()} />
        <Disclosure title="Advanced targets" size="sm"><p>Body</p></Disclosure>
        <Disclosure title="Standard row" size="md"><p>Body</p></Disclosure>
        <LogNowButton onOpen={vi.fn()} />
      </>,
    );

    expect(screen.getByRole("button", { name: "Save" }).className).toContain("btn-md");
    expect(screen.getByRole("button", { name: "Quiet" }).className).toContain("btn-sm");
    expect(screen.getByRole("button", { name: "Action card" }).className).toContain("min-h-11");
    expect(screen.getByRole("button", { name: "Advanced targets" }).className).toContain("min-h-11");
    expect(screen.getByRole("button", { name: "Standard row" }).className).toContain("min-h-12");
    expect(screen.getByRole("button", { name: "Log what you ate" }).className).toContain("h-11");

    const globalsCss = readFileSync(join(ROOT, "app/globals.css"), "utf8");
    expect(globalsCss).toMatch(/\.btn\s*\{[\s\S]*?min-width:\s*44px;\s*min-height:\s*44px/);
    expect(globalsCss).toMatch(/\.btn-sm\s*\{[^}]*min-height:\s*44px/);
    expect(globalsCss).toMatch(/\.btn-sm\.btn-circle\s*\{[^}]*width:\s*44px;\s*height:\s*44px/);
    expect(globalsCss).toMatch(/\.btn-lg\s*\{[^}]*min-height:\s*52px/);
  });

  it("enforces >= 44 px targets on TabCapsule links and AssistantField composer controls", () => {
    render(
      <CapabilitiesProvider value={{ coach: true, scan: true, captureMethods: ["photo"] }}>
        <TabBar />
      </CapabilitiesProvider>,
    );

    const todayLink = screen.getByRole("link", { name: "Today" });
    expect(todayLink.className).toContain("h-[52px]");
    expect(todayLink.className).toContain("min-w-11");

    fireEvent.click(screen.getByRole("button", { name: /Ask JADOS/i }));
    const attach = screen.getByRole("button", { name: "Attach" });
    expect(attach.className).toContain("size-11");

    fireEvent.click(attach);
    for (const label of ["Take a photo", "Upload a photo", "Weigh in", "Open chat"]) {
      expect(screen.getByRole("button", { name: label }).className).toContain("min-h-11");
    }
  });

  it("declares 44 px base button/link floors in jados-kit.css and dash.css", () => {
    const kitCss = readFileSync(join(ROOT, "app/jados-kit.css"), "utf8");
    const dashCss = readFileSync(join(ROOT, "app/dash.css"), "utf8");
    expect(kitCss).toMatch(/\.jados a,\.jados button\{[^}]*min-width:44px;min-height:44px/);
    expect(dashCss).toMatch(/\.dash-picker button\s*\{[^}]*min-height:44px;\s*min-width:44px/);
  });

  it("JB-009: every button on the Nutrition card and the Community row keeps a 44 px floor", () => {
    const removeStyles = installAppStyles();
    const none = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
    const day = { date: "2026-12-12", dayType: "rest", isFloorDay: false, targets: none, consumed: none, slots: [], extras: [] } as unknown as ResolvedDay;
    const store = { days: {}, foods: [], settings: {} } as unknown as Store;
    const { container } = render(
      <>
        <div className="jados"><div className="kit"><Nutrition day={day} store={store}
          live={{ accepted: null, recipeAccessEnabled: false, ruleReviewReady: true }} /></div></div>
        <CommunityTop posts={[]} me={null} profile={vi.fn()} create={vi.fn()} following={vi.fn()}
          discover={vi.fn()} saved={false} showSaved={vi.fn()} messages={vi.fn()} />
      </>,
    );
    const controls = [...container.querySelectorAll(".nutrition button, .communityRow :is(a, button), .head button")];
    expect(controls.length).toBeGreaterThanOrEqual(8);
    expect(controls.slice(0, 3).map((control) => control.textContent)).toEqual(["Day", "Week", "Month"]);
    for (const control of controls) {
      const name = control.getAttribute("aria-label") ?? control.textContent;
      expect(px(getComputedStyle(control).minHeight), name!).toBeGreaterThanOrEqual(44);
    }
    removeStyles();
  });
});
