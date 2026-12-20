// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import DevFreshnessBanner from "@/components/DevFreshnessBanner";

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });
it("flows in the document in dev and renders nothing in production", () => {
  vi.stubEnv("NEXT_PUBLIC_DEV_FRESHNESS", JSON.stringify({ branch: "feat/x", behind: 3 }));
  vi.stubEnv("NODE_ENV", "development");
  const banner = (render(<DevFreshnessBanner />), screen.getByRole("alert"));
  expect([/\b(fixed|absolute|sticky)\b/.test(banner.className), banner.textContent?.includes("feat/x is 3 commits behind main")])
    .toEqual([false, true]);
  cleanup();
  vi.stubEnv("NODE_ENV", "production");
  expect(render(<DevFreshnessBanner />).container.innerHTML).toBe("");
});
