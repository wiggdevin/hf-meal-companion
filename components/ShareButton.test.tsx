import { describe, expect, it } from "vitest";
import { shareButtonLabel, shareFailure, statusForEmptyShare } from "./ShareButton";

// Settings share regressions: empty summary must give visible feedback, and Share API aborts differ from failures.
const named = (name: string) => Object.assign(new Error(name), { name });

describe("ShareButton helpers", () => {
  it.each([["", "empty"], ["Sep 14–20 · 5 meals logged", null]] as const)(
    "statusForEmptyShare(%j) -> %s", (text, expected) => expect(statusForEmptyShare(text)).toBe(expected),
  );

  it.each([
    ["empty", "Nothing to share yet"], ["idle", "Share my week"],
    ["copied", "Copied — ready to paste"], ["error", "Couldn't copy — try again"],
  ] as const)("shareButtonLabel(%s)", (status, label) => expect(shareButtonLabel(status)).toBe(label));

  it.each([
    [named("AbortError"), "cancelled"], [{ name: "AbortError" }, "cancelled"],
    [named("NotAllowedError"), "clipboard"], [new TypeError("bad data"), "clipboard"],
    [named("DataError"), "clipboard"], ["boom", "clipboard"],
  ] as const)("shareFailure(%o) -> %s", (err, outcome) => expect(shareFailure(err)).toBe(outcome));
});
