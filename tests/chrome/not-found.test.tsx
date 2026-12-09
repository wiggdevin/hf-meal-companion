// @vitest-environment jsdom
/**
 * Browser walk 2026-12-08 E2E-7: an unknown route fell back to Next's default 404, whose dark-mode
 * styles set white text over the fixed white `.harvest-ground` layer (a blank screen), with no way
 * back in either mode. The app's own not-found page sits on the app's card in the app's ink
 * (no colour-scheme styles of its own) and links to Today.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import NotFound from "@/app/not-found";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    <a href={href} {...rest}>{children}</a>,
}));

afterEach(cleanup);

describe("app/not-found.tsx", () => {
  it("says the page is not found on the app's card and links to Today", () => {
    const { container } = render(<NotFound />);
    const heading = screen.getByRole("heading", { level: 1, name: "Page not found" });
    expect(heading.className).toContain("text-charcoal");
    expect(heading.closest(".surface")).not.toBeNull();
    expect(container.querySelector("style")).toBeNull();
    expect(screen.getByRole("link", { name: "Go to Today" }).getAttribute("href")).toBe("/");
  });
});
