// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CLEARED } from "@/lib/ai/call-registry";
import PrivacyNotice from "@/components/privacy/PrivacyNotice";
import { PROCESSORS } from "./ProcessorsSection";

const PROVIDER_NAMES: Record<keyof typeof CLEARED, string> = {
  google: "Google Gemini", openrouter: "OpenRouter", typesafe: "TypeSafe (Jev)",
};

describe("Who handles your data", () => {
  afterEach(cleanup);

  it("names every model provider and OpenStreetMap, and the privacy page shows each processor", () => {
    const names = PROCESSORS.map((p) => p.name);
    for (const provider of Object.keys(CLEARED) as (keyof typeof CLEARED)[]) expect(names).toContain(PROVIDER_NAMES[provider]);
    expect(PROCESSORS).toContainEqual({ name: "OpenStreetMap",
      what: "The area and country you type, and rounded coordinates, go through our server. "
        + "Map tiles load straight from OpenStreetMap, which sees your IP address and the part of the map you are looking at." });
    render(<PrivacyNotice deletionEnabled={false} />);
    for (const p of PROCESSORS) expect([Boolean(screen.getByText(p.name)), Boolean(screen.getByText(p.what))]).toEqual([true, true]);
  });
});
