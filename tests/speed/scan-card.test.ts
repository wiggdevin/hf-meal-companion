/** T0 §3 / §6 barcode path: optimistic card on Today, off-plan flags, and W017 qty/unit parity. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { catalogCard, scanItemAmount } from "@/lib/log/catalog-card";
import { offPlanFor } from "@/lib/catalog-client";
import { buildCommitRequest, localDateOf } from "@/lib/log-client";
import { commitLogEntry, pendingEntryIds } from "@/lib/log-commit-client";
import { getDay } from "@/lib/store";
import { AT, ENTRY_ID, ITEM_ID, REF_ID, hangingFetch, makeRevision, readRepo } from "./_fixtures";
import { resetSpeedEnv } from "./_harness";

vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "user-a" } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  }),
}));

const REVISION = makeRevision();
const baseCard = (over: Record<string, unknown> = {}) => catalogCard({
  revision: REVISION, entryId: ENTRY_ID, itemId: ITEM_ID, foodRefId: REF_ID,
  grams: 90, qty: 1, portion: null, at: AT, ...over,
});

beforeEach(async () => { await resetSpeedEnv(); });

describe("the card a scan puts on Today", () => {
  it("carries the numbers the sheet is showing and the id the commit sends", () => {
    const card = baseCard({ portion: { description: "1 pouch (90 g)" } });
    const request = buildCommitRequest({
      entryId: ENTRY_ID, eatenAt: AT, tz: "UTC", slot: "meal-2", method: "barcode",
      items: [{ id: ITEM_ID, foodRefId: REF_ID, revision: REVISION, grams: 90, qty: 1, unit: "portion", portionId: 5 }],
    });
    expect(card.items?.map((i) => i.id)).toEqual(request.items.map((i) => i.id));
    expect(card.macros.kcal).toBe(54);
    expect(card.portionLabel).toBe("1 × 1 pouch (90 g)");
  });

  it("is on the day, and marked pending, before the commit answers", async () => {
    const card = baseCard();
    const request = buildCommitRequest({
      entryId: ENTRY_ID, eatenAt: AT, tz: "UTC", slot: "meal-2", method: "barcode",
      items: [{ id: ITEM_ID, foodRefId: REF_ID, revision: REVISION, grams: 90, qty: 90, unit: "g", portionId: null }],
    });
    const date = localDateOf(AT);
    void commitLogEntry(request, { fetchImpl: hangingFetch(), timingPath: "barcode", optimistic: { date, entry: card } });
    await vi.waitFor(() => expect(getDay(date)?.extras ?? []).toHaveLength(1));
    expect(await pendingEntryIds()).toContain(ENTRY_ID);
  });

  it("marks a blocked match off-plan the moment it goes up", () => {
    const flags = offPlanFor({
      description: "Wheat biscuits", brand: "Brand", policy: { verdict: "blocked", reason: "allergen:gluten" },
    });
    expect(baseCard({ flags }).flags).toContain("gluten");
  });

  it("is what the scan sheet commits with", () => {
    const source = readRepo("components/ScanConfirmSheet.tsx");
    expect(source).toMatch(/optimistic:\s*\{/);
    expect(source).toMatch(/catalogCard\(/);
    expect(source).toMatch(/flags: offPlanFor\(match\)/);
    expect(source).toMatch(/optimistic: \{ date: request\.local_date/);
    expect(source).not.toMatch(/localDateOf\(at\)/);
  });
});

describe("what a scan commit stores for its item", () => {
  it("stores grams as the qty in g when no portion is picked", () => {
    expect(scanItemAmount({ grams: 300, qty: 3, portionId: null }))
      .toEqual({ grams: 300, qty: 300, unit: "g", portionId: null });
    expect(baseCard({ grams: 300, qty: 3 }).items?.[0]).toMatchObject({ qty: 300, unit: "g" });
  });

  it("keeps the count for a picked portion", () => {
    expect(scanItemAmount({ grams: 180, qty: 2, portionId: 5 }))
      .toEqual({ grams: 180, qty: 2, unit: "portion", portionId: 5 });
  });

  it("is what both scan commits send", () => {
    for (const file of ["components/ScanConfirmSheet.tsx", "components/coach/blocks/log_draft.tsx"]) {
      const source = readRepo(file);
      expect(source).toMatch(/\.\.\.scanItemAmount\(edits\)/);
      expect(source).not.toMatch(/portionId === null \? "g"/);
    }
  });
});
