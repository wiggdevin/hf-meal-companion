// Phase 13 §3.3 / §9 R8: lookup source links and subject validation.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendLookupSources } from "@/lib/coach/lookup-sources";
import { MAX_SUBJECT_LENGTH, validateLookupSubject } from "@/lib/coach/lookup-subject";
import type { LookupToolResult } from "@/lib/coach/lookup-types";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { fakeDb, noClassify } from "./_w4c2_db";

const found: LookupToolResult = {
  ok: true, subject: "Wheat Thins", resolvedName: "Wheat Thins, Original", foodRefId: "food-1",
  brand: "Nabisco", answer: "Wheat Thins Original list no animal ingredients.",
  sources: [{ uri: "https://example.com/wheat-thins", title: "Example" }],
  webSearchQueries: 1, evidence: { level: "no_evidence", labelComplete: false },
};

describe("lookup sources & subject validation", () => {
  beforeEach(() => vi.stubEnv("COACH_ENABLED", "1"));
  afterEach(() => vi.unstubAllEnvs());

  it("appends unique source links and surfaces them in lookup turns", async () => {
    expect(appendLookupSources("They look vegan.", [
      { uri: "https://a.example/x", title: "A" }, { uri: "https://a.example/x", title: "A" },
      { uri: "https://b.example/y", title: null }]))
      .toBe("They look vegan.\n\nSources: A (https://a.example/x); https://b.example/y");
    expect(appendLookupSources("They look vegan.", [])).toBe("They look vegan.");
    const db = fakeDb().client; let n = 0;
    const res = await runTurn(db, db, "user-1", { threadId: null, messageId: "3f1b1a2c-0000-4000-8000-000000000020",
      text: "Are Wheat Thins vegan?", now: "2026-09-19T10:00:00-06:00", tz: "America/Denver" }, {
      generate: vi.fn().mockResolvedValueOnce({ kind: "tool", calls: [{ name: "lookup", args: { subject: "Wheat Thins" } }] })
        .mockResolvedValueOnce({ kind: "final", text: "They list no animal ingredients." }) as never,
      classifyIntent: noClassify(), verifyReply: vi.fn().mockResolvedValue({ flagged: false, p: null }) as never,
      newId: () => `generated-${++n}`, ports: { lookup: vi.fn(async () => found) } as never });
    const reply = res.messages.at(-1)?.content ?? "";
    expect(reply).toContain("They list no animal ingredients.");
    expect(reply).toContain("https://example.com/wheat-thins");
  });

  it.each([
    ["Cheerios", undefined, null],
    ["Chick-fil-A grilled chicken sandwich", undefined, null],
    ["016000275867", undefined, null],
    ["Cheerios 12345678", undefined, null],
    ["", undefined, "empty"],
    ["   ", undefined, "empty"],
    ["a".repeat(MAX_SUBJECT_LENGTH), undefined, null],
    ["a".repeat(MAX_SUBJECT_LENGTH + 1), undefined, "too_long"],
    ["sugar 250mg", undefined, "digits"],
    ["I am 34 years old", undefined, "digits"],
    ["016000275867 and 123456789", undefined, "digits"],
    ["a 7-digit code 1234567", undefined, "digits"],
    ["a 15-digit code 123456789012345", undefined, "digits"],
    ["am I having a flare", undefined, "medical"],
    ["is this a symptom of something", undefined, "medical"],
    ["my favorite snack", undefined, "first_person"],
    ["I'm eating oatmeal", undefined, "first_person"],
    ["Sam's protein bar", { userName: "Sam" }, "name"],
    ["Samsung protein bar", { userName: "Sam" }, null],
    ["colitis crackers", { conditions: ["colitis"] }, "condition"],
    ["peanut butter jar", { allergens: ["peanut"] }, "allergy"],
    ["my 250mg supplement", { userName: "my" }, "digits"],
  ])("validateLookupSubject(%j) -> %j", (s, opts, expected) => expect(validateLookupSubject(s, opts)).toBe(expected));
});
