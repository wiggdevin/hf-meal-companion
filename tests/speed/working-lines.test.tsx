/** T0 §2 — WorkingLine mounts on both portion and scan commit views while saving. */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import LogFoodPortion from "@/components/LogFoodSheet.Portion";
import ScanConfirmSheet from "@/components/ScanConfirmSheet";
import type { BarcodeMatch, BarcodeResponse } from "@/lib/barcode/client";
import { REF_ID, makeRevision, readRepo } from "./_fixtures";

vi.mock("@/components/WorkingLine", () => ({
  default: ({ active, step }: { active: boolean; step: string }) =>
    active ? <p data-working={step}>working</p> : null,
}));

const REVISION = makeRevision({
  description: "Chicken breast, roasted", brand: null, source: "fdc_sr_legacy", version_label: "2026-04",
  per_100g: { energy_kcal: 165, protein: 31, carbohydrate: 0, fat_total: 3.6 },
  portions: [{ id: 3, description: "3 oz", gramWeight: 85, isDefault: true }],
});
const MATCH = {
  foodRefId: REF_ID, catalogFoodId: 41, revisionId: 910, description: "Ella's pouch",
  brand: "Ella's Kitchen", source: "off", qualityClass: "label", qualityFlags: [],
  per100g: { energy_kcal: 60, protein: 1, carbohydrate: 12, fat_total: 0.4 },
  portions: [{ id: 5, description: "1 pouch (90 g)", gramWeight: 90, isDefault: true }],
  ingredientsText: null, allergenTags: [], attribution: null, policy: { verdict: "allowed" },
} as unknown as BarcodeMatch;
const RESPONSE: BarcodeResponse = { status: "resolved", gtin14: "00000000000000", cached: false, match: MATCH };
const noop = () => {};
const portionMarkup = (saving: boolean) => renderToStaticMarkup(
  <LogFoodPortion revision={REVISION} portion={null} qty={1} grams={100} gramsText="100" mode="food"
    canCommit={!saving} saving={saving} onPortion={noop} onQty={noop} onGramsText={noop}
    onConfirm={noop} onBack={noop} onClose={noop} />
);

describe("logging a catalog food", () => {
  it("says what it is doing while the commit is in flight", () => {
    expect(portionMarkup(true)).toContain('data-working="commit"');
  });

  it("says nothing at all before she taps Log it", () => {
    expect(portionMarkup(false)).not.toContain("data-working");
  });
});

describe("logging a scanned food", () => {
  it("says nothing at all before she taps Log it", () => {
    const markup = renderToStaticMarkup(
      <ScanConfirmSheet response={RESPONSE} slot="meal-2" onLogged={noop} onClose={noop} />
    );
    expect(markup).toContain("Log it");
    expect(markup).not.toContain("data-working");
  });

  it("mounts the line for the commit, active exactly while it is saving", () => {
    expect(readRepo("components/ScanConfirmSheet.tsx")).toMatch(/<WorkingLine active=\{saving\} step="commit"/);
  });
});
