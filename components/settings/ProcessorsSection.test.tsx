// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CLEARED } from "@/lib/ai/call-registry";
import PrivacyNotice from "@/components/privacy/PrivacyNotice";
import { PROCESSORS } from "./ProcessorsSection";
import { DELETED_ITEMS } from "./deleted-items";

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

  it.each([
    ["Stripe", /^Only when paid memberships are on .*never see the card number/], ["Resend", /^Only when membership emails are on.*email address/],
    ["Google sign-in", /^Only if you choose Continue with Google/], ["The speech service of your browser", /^Only when you dictate in a browser tab/],
    ["overpass-api.de", /rounded coordinates/], ["openFDA", /Nothing about you is sent/], ["AI apps you connect", /^Only if you make a token/],
    ["OpenRouter", /voice note only when Gemini fails.*receipt only when reading receipts is on/], ["Google Gemini", /set it up \(without your age and sex\).*Community for safety/],
    ["GitHub", /^Only when the nightly backup is on.*encrypts the copy/], ["The website of a recipe", /^Only when you paste its link/],
    ["Supabase", /mail service, which sees your email address/],
  ])("names %s, when it gets data and which", (name, what) => {
    expect(PROCESSORS.find((p) => p.name === name)?.what).toMatch(what);
  });
});

describe("What is stored, deleted and kept", () => {
  afterEach(cleanup);

  it.each([/workouts/i, /private routes/, /training plans/, /training coach/, /Community profile, posts, photos, videos, comments and messages/, /clubs you started/, /reminders/])(
    "lists %s among what an account holds and loses", (words) => { expect(DELETED_ITEMS.join("\n")).toMatch(words); });

  it.each([true, false])("says what stays after a deletion (deletion switched on: %s), and promises no time limit", (deletionEnabled) => {
    render(<PrivacyNotice deletionEnabled={deletionEnabled} />);
    const section = screen.getByRole("region", { name: "Delete your account" }), text = section.textContent ?? "";
    expect(section.id).toBe("delete");
    for (const kept of ["If you ever paid", "for our bookkeeping", "Stripe also keeps its own record", "Reports other people sent about",
      "already copied from you", "a scrambled form of your address", "Copies on another phone", "do not cancel it there",
      "Lines in the log of our server", "your plan, the dates and amounts", "Backup copies"]) expect(text).toContain(kept);
    expect(text).not.toContain("everything in it for good.");
    expect(text).not.toMatch(/\d+ (days?|months?|years?)|by law|legally/i);
  });
});
