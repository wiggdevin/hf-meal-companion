// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import HfLogo, { hfLogoSrc } from "@/components/brand/HfLogo";
afterEach(cleanup);
describe("HfLogo", () => {
  it("renders JADOS monogram for dark surfaces, decorative variant, and auto pair", () => {
    render(<HfLogo variant="monogram" tone="dark" height={32} />);
    const img = screen.getByRole("img", { name: "JADOS" });
    expect(img.getAttribute("src")).toContain("hf-monogram-on-dark.svg");
    expect([img.getAttribute("height"), img.getAttribute("width")]).toEqual(["32", "40"]);
    cleanup();
    const deco = render(<HfLogo decorative />).container.querySelector("img")!;
    expect([deco.getAttribute("alt"), deco.getAttribute("aria-hidden")]).toEqual(["", "true"]);
    cleanup();
    const auto = render(<HfLogo tone="auto" variant="monogram" />);
    expect([auto.container.querySelectorAll("img").length, screen.getAllByRole("img", { name: "JADOS" }).length]).toEqual([2, 1]);
  });
  it.each([["horizontal", "light"], ["horizontal", "dark"], ["monogram", "light"], ["monogram", "dark"]] as const)(
    "ships public asset for %s/%s", (v, t) => expect(existsSync(join(process.cwd(), "public", hfLogoSrc(v, t)))).toBe(true));
});
