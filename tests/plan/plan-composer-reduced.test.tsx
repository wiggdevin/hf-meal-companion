// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RISE, plateauWidth, tabPath, tabRegionPath } from "@/components/plan/composer/tab-shape";
import { COMPOSER_HEIGHT, COMPOSER_WIDTH, baseComposer, installComposerFormBox } from "./_composer";

vi.mock("motion/react", async (orig) => ({ ...(await orig<typeof import("motion/react")>()), useReducedMotion: () => true }));
installComposerFormBox();
afterEach(cleanup);
it("fades the whole raised outline in over the flat pill under reduced motion", async () => {
  const { container } = baseComposer({ onDocument: () => {} });
  const svg = container.querySelector("svg[data-tab-motion]")!;
  const plateau = plateauWidth(2);
  const raised = svg.querySelector<SVGGElement>('[data-shape="raised"]')!;
  const raisedD = tabPath({ width: COMPOSER_WIDTH, height: COMPOSER_HEIGHT, rise: RISE, spread: 1, plateau });
  expect([svg.getAttribute("data-tab-motion"), svg.querySelector('[data-shape="morph"]'),
    svg.querySelector('[data-shape="flat"] path[data-shape-fill]')!.getAttribute("d"),
    raised.querySelector("path[data-shape-fill]")!.getAttribute("d"), raised.style.opacity,
    raised.querySelector("path[data-shape-tab]")!.getAttribute("d"), raised.querySelector("clipPath path")!.getAttribute("d")])
    .toEqual(["fade", null, tabPath({ width: COMPOSER_WIDTH, height: COMPOSER_HEIGHT, rise: 0, spread: 0, plateau }),
      raisedD, "0", raisedD, tabRegionPath({ width: COMPOSER_WIDTH, height: COMPOSER_HEIGHT, rise: RISE, spread: 1, plateau })]);
  fireEvent.click(screen.getByRole("button", { name: "Add a photo or file" }));
  expect(screen.getByRole("button", { name: "Take a photo" })).toBeTruthy();
  expect(raised.querySelector("path[data-shape-fill]")!.getAttribute("d")).toBe(raisedD);
  await waitFor(() => expect(raised.style.opacity).toBe("1"));
});
