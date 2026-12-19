import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import TabBar from "@/components/TabBar";

vi.mock("next/navigation", () => ({ usePathname: vi.fn(() => "/"), useRouter: () => ({ push: vi.fn() }) }));

const tabs = (m: string) => (m.match(/<a /g) ?? []).length;

describe("TabBar NEXT_PUBLIC_COACH_ENABLED", () => {
  it("keeps four labelled destinations and the JADOS bubble when unset", () => {
    const m = renderToStaticMarkup(<TabBar />);
    expect(tabs(m)).toBe(4);
    for (const s of ['href="/"', 'href="/shop"', 'href="/train"', 'href="/community"',
      'data-dock-assistant="true"', ">Today</span>", ">Shop</span>", ">Train</span>", ">Community</span>"]) {
      expect(m).toContain(s);
    }
    expect(m).not.toContain('href="/coach"');
    expect(m.indexOf('href="/community"')).toBeLessThan(m.indexOf('data-dock-assistant="true"'));
    expect((m.match(/aria-current="page"/g) ?? []).length).toBe(1);
  });

  it("does not change the dock geometry when set", async () => {
    vi.stubEnv("NEXT_PUBLIC_COACH_ENABLED", "1");
    vi.resetModules();
    const { default: EnabledTabBar } = await import("@/components/TabBar");
    const m = renderToStaticMarkup(<EnabledTabBar />);
    vi.unstubAllEnvs();
    expect(tabs(m)).toBe(4);
    expect(m).toContain('data-dock-assistant="true"');
  });
});
