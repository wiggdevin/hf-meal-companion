// @vitest-environment jsdom
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import CoachScreen from "@/app/coach/CoachScreen";
import NotFound from "@/app/not-found";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";

const nav = vi.hoisted(() => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/coach", useRouter: () => nav }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@/components/CoachChat", () => ({ default: () => { throw new Error("CoachChat must not mount while the capability is off"); } }));
beforeEach(() => { sessionStorage.clear(); Object.values(nav).forEach((fn) => fn.mockReset()); });
afterEach(cleanup);
it("shows CoachScreen unavailable state without mounting chat when coach is off", () => {
  render(<CapabilitiesProvider value={{ coach: false, scan: false, captureMethods: [] }}><CoachScreen /></CapabilitiesProvider>);
  expect([Boolean(screen.getByRole("heading", { name: "Dash" })), screen.queryByRole("button", { name: "New thread" }),
    screen.queryByText("Loading your conversation…")]).toEqual([true, null, null]);
  expect(screen.getByRole("status").textContent).toContain("JADOS is unavailable right now");
});
it("renders app/not-found.tsx on the app card without inline dark-mode styles and links to Today", () => {
  const { container } = render(<NotFound />);
  const heading = screen.getByRole("heading", { level: 1, name: "Page not found" });
  expect([heading.className.includes("text-charcoal"), Boolean(heading.closest(".surface")),
    container.querySelector("style"), screen.getByRole("link", { name: "Go to Today" }).getAttribute("href")])
    .toEqual([true, true, null, "/"]);
});
