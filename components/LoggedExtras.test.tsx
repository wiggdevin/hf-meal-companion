// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LoggedFood, Store } from "@/lib/types";
import { makeLoggedFood, makeLoggedItem } from "@/tests/helpers/coloc/components/_helpers-a";
import { LoggedExtraCard, LOST_LINE, STALE_LINE, UNSAVED_LINE } from "./LoggedExtras";

const REF = "aaaaaaaa-0000-4000-8000-000000000001";
const ENTRY = makeLoggedFood();
const SNACK = makeLoggedFood({
  id: "entry-1", foodId: "meal", name: "Spaghetti bolognese", slot: "snack", portionLabel: "1 item",
  grams: 350, macros: { kcal: 480, protein: 21, carbs: 61.3, fat: 15.8 }, at: "2026-09-20T20:00:00.000Z",
});
const days = {
  "2026-10-12": { extras: [{ ...makeLoggedFood({
    id: "e1", foodId: "meal", name: "Banana", portionLabel: "1", grams: 120,
    macros: { kcal: 100, protein: 1, carbs: 25, fat: 0 }, at: "2026-10-12T08:00:00.000Z",
    items: [makeLoggedItem({
      seq: 1, food_ref_id: REF, grams: 120, unit: "each", foodId: REF, name: "Banana",
      portionLabel: "1", macros: { kcal: 100, protein: 1, carbs: 25, fat: 0 },
    })],
  }), rev: 2 }] },
};
vi.mock("@/lib/store", () => ({ loadStore: () => ({ days }) as unknown as Store }));
const { default: LoggedBeforeLine } = await import("./LoggedBeforeLine");

const card = (props: Record<string, unknown> = {}, entry: LoggedFood = ENTRY) =>
  renderToStaticMarkup(<LoggedExtraCard entry={entry} pending={false} onOpen={() => {}} {...props} />);
afterEach(cleanup);

describe("LoggedExtraCard", () => {
  it("avoids text halo, orders title before slot, and gives snacks ticket with matched art", () => {
    const base = card(), snack = card({}, SNACK), yogurt = card({}, { ...SNACK, name: "Yogurt and berries" });
    expect(base).not.toMatch(/class="[^"]*\bts\b/); expect(base).not.toContain('data-after-dark-snack="true"');
    for (const s of ["Spaghetti bolognese", "Snack", 'data-after-dark-snack="true"', 'data-card-edit="true"',
      "url=%2Fmeal-art%2Fpasta.webp", "Illustrative photo"]) expect(snack).toContain(s);
    expect(snack.indexOf("Spaghetti bolognese")).toBeLessThan(snack.indexOf("Snack"));
    expect(snack).not.toContain("/meal-art/yogurt.webp");
    expect(yogurt).toContain("url=%2Fmeal-art%2Fyogurt.webp"); expect(yogurt).toContain("Illustrative photo");
  });

  it("renders sync, stale, pending, unsaved, lost, and retry feedback states", () => {
    const pending = card({ pending: true }), unsaved = card({ unsaved: true, onRetry: () => {} });
    const lost = card({ lost: true }), retrying = card({ unsaved: true, onRetry: () => {}, retryState: "pending" });
    expect(pending).toContain('aria-label="Not synced yet"'); expect(pending).toContain('data-feedback-state="pending"');
    expect(card()).not.toContain('aria-label="Not synced yet"'); expect(card()).not.toContain("data-feedback-state");
    expect(card({ stale: true })).toContain(STALE_LINE); expect(card({ stale: true, pending: true })).not.toContain(STALE_LINE);
    expect(unsaved).toContain(UNSAVED_LINE);
    expect(unsaved).toMatch(/<button[^>]*class="[^"]*\btap\b[^"]*\btext-alert\b[^"]*"[^>]*>Not saved yet/);
    expect(lost).toContain(LOST_LINE); expect(lost).toMatch(/text-alert[^"]*">Not saved\. Log it again\./);
    expect(card()).not.toContain(LOST_LINE);
    expect(retrying).toMatch(/<button[^>]*data-feedback-state="pending"[^>]*>Not saved yet/);
    expect(retrying).toMatch(/<button[^>]*aria-busy="true"[^>]*>Not saved yet/);
  });

  it("renders kcal pending, off-plan, partial bounds, unknown mass, and not-saved precedence", () => {
    const unmeasured = card({ measured: false }, { ...ENTRY, items: [{ name: "Rice", grams: 200 }] as never });
    expect(unmeasured).toContain("kcal pending"); expect(unmeasured).not.toContain("0 kcal");
    expect(card({}, { ...ENTRY, flags: ["off-plan"] } as LoggedFood)).toContain("off-plan");
    expect(card()).not.toContain("off-plan");

    const partial = card({}, { ...ENTRY, nutritionPartial: true });
    expect(partial).toMatch(/at least <span class="kcal[^"]*">500<\/span> kcal/);
    expect(partial).toContain("data-partial"); expect(partial).toContain(" · partial"); expect(partial).not.toContain("off-plan");
    expect(partial.replace(/<[^>]+>/g, "").replace(/\u00a0/g, " "))
      .toContain("1 × plate · at least 500 kcal, 40 PRO, 50 CAR, 10 FAT");
    expect(card()).not.toContain("at least"); expect(card()).not.toContain("partial");
    const both = card({}, { ...ENTRY, flags: ["off-plan"], nutritionPartial: true });
    expect(both.indexOf("off-plan")).toBeLessThan(both.indexOf(" · partial"));

    const pendingPartial = card({}, { ...ENTRY, nutritionPartial: true, items: [{ name: "Stew", grams: 300 }] as never });
    expect(pendingPartial).toContain("kcal pending");
    expect(pendingPartial).not.toContain("at least"); expect(pendingPartial).not.toContain("partial");

    const bowl = card({}, { ...ENTRY, name: "Oatmeal", qty: 2, grams: 0, massUnknown: true, portionLabel: "bowl" });
    expect(bowl).not.toContain("0 g"); expect(bowl.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")).toContain("2 × bowl");
    expect(bowl).toContain("data-partial"); expect(bowl).toContain(" · partial");

    const refused = card({ onRetry: () => {} }, { ...ENTRY, notSaved: "Not saved: the server would not take it. Try again." });
    expect(refused).toContain("Not saved. Try again.");
    expect(refused).toContain('title="Not saved: the server would not take it. Try again."');
    expect(card()).not.toContain("Not saved. Try again.");
    const bothUnsaved = card({ unsaved: true, onRetry: () => {} }, { ...ENTRY, notSaved: "Not saved: try again." });
    expect(bothUnsaved).toContain(UNSAVED_LINE); expect(bothUnsaved).not.toContain("Not saved. Try again.");
  });

  it("falls back cleanly for unknown slot entries and labels every known slot", () => {
    const unknown = (extra: Partial<LoggedFood>) => card({}, { ...ENTRY, slot: "second-breakfast" as LoggedFood["slot"], ...extra });
    expect(unknown({})).not.toContain("Snack");
    expect(unknown({ name: "Meal", items: [
      makeLoggedItem({ id: "i1", seq: 1, food_ref_id: "r1", grams: 120, name: "Chicken" }),
      makeLoggedItem({ id: "i2", seq: 2, food_ref_id: "r2", grams: 180, name: "Rice" }),
    ] })).toContain("Chicken &amp; Rice");
    expect(unknown({ name: "Leftovers" })).toContain("Leftovers");
    expect(unknown({ name: "", items: [] })).toContain("Logged food");
    for (const [slot, label] of [
      ["meal-1", "Meal 1"], ["meal-2", "Meal 2"], ["meal-3", "Meal 3"], ["pouches-pre", "Pre-training carbs"],
      ["post-refuel", "Post-training refuel"], ["hot-chocolate", "Hot chocolate"], ["coffee", "Coffee"], ["snack", "Snack"],
    ] as [LoggedFood["slot"], string][]) expect(card({}, { ...ENTRY, slot })).toContain(label);
  });
});

it("LoggedBeforeLine names an earlier match and stays silent when unmatched", () => {
  render(<LoggedBeforeLine refs={[REF]} />);
  expect(screen.getByText(/You logged this before, on/)).toBeTruthy();
  cleanup(); expect(render(<LoggedBeforeLine refs={[null]} />).container.textContent).toBe("");
});
