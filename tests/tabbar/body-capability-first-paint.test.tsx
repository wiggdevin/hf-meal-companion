import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import TabBar from "@/components/TabBar";

vi.mock("next/navigation", () => ({ usePathname: vi.fn(() => "/"), useRouter: () => ({ push: vi.fn() }) }));

describe("TabBar's first render stays geometry-stable", () => {
  it("always renders the four fixed destinations and the JADOS bubble", () => {
    const markup = renderToStaticMarkup(<TabBar />);
    for (const h of ['href="/"', 'href="/shop"', 'href="/train"', 'href="/community"', 'data-dock-assistant="true"']) {
      expect(markup).toContain(h);
    }
    expect(markup.match(/<a /g)).toHaveLength(4);
  });

  it("does not vary when a caller passes a Body capability result", () => {
    expect(renderToStaticMarkup(<TabBar bodyCapability="enabled" />)).toBe(renderToStaticMarkup(<TabBar />));
  });
});
