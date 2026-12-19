/** Pure commit guards: edit-base row completeness and single sheet save verdict. */
import { describe, expect, it } from "vitest";
import { isCompleteEntryRow } from "@/lib/log/entry-row";
import { outcomeFor, savedFrom } from "@/lib/log/outcome";
import type { CommitResult } from "@/lib/log-commit-client";
import { ALT_ID, DELETED_AT, ENTRY_ID, ITEM_ID, REF_ID, readRepo } from "./_fixtures";

const COMPLETE = {
  id: ENTRY_ID, rev: 3,
  items: [{ id: ITEM_ID, seq: 1, food_ref_id: REF_ID, grams: 100, unit: "g", snapshot: {} }],
};
const ENTITY = { id: ENTRY_ID, rev: 4, items: [] };

describe("isCompleteEntryRow", () => {
  it.each([
    ["a complete row", COMPLETE, true],
    ["only id, grams and snapshot", { ...COMPLETE, items: [{ id: ITEM_ID, grams: 100, snapshot: {} }] }, false],
    ["one thin item among complete ones", { ...COMPLETE, items: [...COMPLETE.items, { id: ALT_ID, grams: 50, snapshot: {} }] }, false],
    ["no revision", { ...COMPLETE, rev: null }, false],
    ["no items", { ...COMPLETE, items: [] }, false],
    ["undefined", undefined, false],
    ["a deleted row", { ...COMPLETE, deleted_at: DELETED_AT }, false],
  ])("%s -> %s", (_label, row, expected) => {
    expect(isCompleteEntryRow(row)).toBe(expected);
  });
});

describe("what counts as saved", () => {
  it.each([
    ["a 2xx the client could not read", { status: "accepted" } as CommitResult],
    ["a conflict that hands back the entry", { status: "conflict", current_rev: 4, entity: ENTITY } as unknown as CommitResult],
    ["a queued write", { status: "queued" } as CommitResult],
  ])("closes the sheet for %s", (_name, result) => {
    expect(outcomeFor(result).keep).toBe(true);
    expect(savedFrom(result).ok).toBe(true);
  });

  it.each([
    ["a named refusal", { status: "invalid", issues: [] } as unknown as CommitResult],
    ["an entry another tab owns", { status: "owned_elsewhere" } as CommitResult],
  ])("keeps the sheet open for %s, with the reason", (_name, result) => {
    const saved = savedFrom(result);
    expect(saved.ok).toBe(false);
    expect(saved.ok === false && saved.message.length > 0).toBe(true);
  });

  it("says a food was updated in the words that path has always used", () => {
    const stale = savedFrom({ status: "stale_revision" } as unknown as CommitResult);
    expect(stale.ok === false && stale.message).toBe("That food was updated. Log it from search.");
  });
});

describe("the sheets", () => {
  it.each(["CaptureSheet.tsx", "ScanConfirmSheet.tsx"])(
    "%s decides from the verdict, not from a list of statuses", (name) => {
      const source = readRepo(`components/${name}`);
      expect(source).toMatch(/savedFrom|outcomeFor/);
      expect(source).not.toMatch(/status === "ok" \|\| result\.status === "queued"/);
      expect(source).not.toMatch(/status !== "ok" && result\.status !== "queued"/);
    });
});
