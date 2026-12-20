import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import RootLayout, { metadata } from "./layout";
vi.mock("server-only", () => ({}));
vi.mock("next/font/local", () => ({ default: () => ({ variable: "font-face", className: "", style: {} }) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-nonce": "test-nonce" }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/AuthGate", () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="auth-gate">{children}<span data-testid="gate-end" /></div>
  ),
}));
vi.mock("@/components/TabBar", () => ({ default: () => <nav data-testid="tab-bar" /> }));
describe("RootLayout", () => {
  it("wraps children and chrome in AuthGate with children first", async () => {
    const html = renderToStaticMarkup(await RootLayout({ children: <div data-testid="page-content">hello</div> }));
    const [gate, end, child, bar] = ["auth-gate", "gate-end", "page-content", "tab-bar"].map((id) => html.indexOf(`data-testid="${id}"`));
    expect(gate).toBeGreaterThan(-1);
    expect(child).toBeGreaterThan(gate);
    expect(child).toBeLessThan(end);
    expect(bar).toBeGreaterThan(child);
    expect(bar).toBeLessThan(end);
  });
  it("applies the request CSP nonce and keeps the default status bar style", async () => {
    expect(renderToStaticMarkup(await RootLayout({ children: null }))).toMatch(/<script nonce="test-nonce">/);
    expect(metadata.appleWebApp).toMatchObject({ statusBarStyle: "default" });
  });
});
