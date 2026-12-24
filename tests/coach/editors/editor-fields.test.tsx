// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import AllergenFindingLines from "@/components/coach/editors/AllergenFindingLines";
import BarcodeDraftEditor from "@/components/coach/editors/BarcodeDraftEditor";
import CaptureDraftEditor from "@/components/coach/editors/CaptureDraftEditor";
import { buildDraft } from "@/lib/capture/propose";
import type { DraftItem, ProposeResponse } from "@/lib/capture/types";
import { deterministicSanity } from "@/lib/log/sanity";
import { HELD_ALLERGEN_TEXT } from "@/lib/policy/allergen-holds";
import { btn, checkHtml, click, hasText, minTap, noop, noRole, noText } from "@/tests/coach/_w4c1_b3_helpers";
import { barcodeResponse, captureProposal } from "@/tests/coach/editors/fixtures";

const palm = { 1: [{ id: 7, description: "one palm", gramWeight: 100, isDefault: true }] };
const subPortions = [{ id: 71, description: "1 small sandwich", gramWeight: 120, isDefault: false },
  { id: 72, description: "1 sandwich", gramWeight: 180, isDefault: true }];
const capEl = (draft: Parameters<typeof CaptureDraftEditor>[0]["draft"], extra = {}) =>
  <CaptureDraftEditor draft={draft} onCommit={noop} onSearchManually={noop} onDismiss={noop} {...extra} />;
const barEl = (extra = {}) => <BarcodeDraftEditor draft={{ response: barcodeResponse, slot: "meal-2" }}
  onCommit={noop} onSearchManually={noop} onDismiss={noop} {...extra} />;
const fItem = (seq: number, label: string, confidence: number, patch: Partial<DraftItem> = {}): DraftItem => ({
  ...captureProposal.items[0], seq, label, confidence, catalogFoodRevisionId: 20 + seq,
  foodRefId: `3333333${seq}-3333-4333-8333-333333333333`, grams: 150, qty: 1, unit: "whole",
  portionId: null, alternatives: [], ...patch });
const renderFollow = (items: DraftItem[], onCommit = vi.fn()) => {
  const proposal: ProposeResponse = { ...captureProposal, method: "text", items, notes: [] };
  render(capEl({ proposal, portions: Object.fromEntries(items.map((r) => [r.seq, subPortions])) }, { onCommit }));
  return onCommit;
};
afterEach(cleanup);

describe("draft editor fields", () => {
  it("keeps every barcode confirmation field, the not verified warning included, in the"
    + " extracted editor", () => {
    const markup = renderToStaticMarkup(barEl({ onFavorite: noop }));
    expect(markup).toMatchSnapshot();
    checkHtml(markup, ["Not verified — check the pack", "Favourite this food", "Portion", "6 crackers",
      "How many", "30 g", "Slot", "Meal 2", "Ingredients", "Rice, sea salt", "Log it", "Search manually", "Dismiss"]);
  });

  it("shows the no ingredient list warning only when the product has no list", () => {
    const { match } = barcodeResponse;
    const markup = renderToStaticMarkup(barEl({ draft: { response: { ...barcodeResponse, match: { ...match, ingredientsText: null } }, slot: "meal-2" } }));
    checkHtml(markup, ["No ingredient list — check the pack"]);
    expect(markup).not.toContain("Not verified");
  });

  it("keeps every capture confirmation field, the try another match row included, in the"
    + " extracted editor", () => {
    const markup = renderToStaticMarkup(capEl({ proposal: captureProposal, slot: "meal-1", portions: palm },
      { onRerunAsLabel: noop }));
    expect(markup).toMatchSnapshot();
    checkHtml(markup, ["Check the amount.", "Roast chicken", "Best guess. Check it.", "Not checked",
      "Grams", "120 g", "Portion", "one palm", "Try another match", "Chicken breast", "Remove",
      "Slot", "Meal 1", "Log it", "Search manually", "This was a nutrition label", "Dismiss"]);
  });

  it("keeps portion pills >= 44px, shows allergen findings only when present, and prefixes held lines", () => {
    render(barEl()); ["Meal 2", "30 g · 6 crackers", "100 g"].forEach((n) => minTap(btn(n))); cleanup();
    render(capEl({ proposal: captureProposal, slot: "meal-1", portions: palm }));
    ["Meal 1", "one palm · 100 g", "Chicken breast"].forEach((n) => minTap(btn(n))); cleanup();
    const withAllergens = { ...captureProposal, items: [{ ...captureProposal.items[0], policy: {
      verdict: "unverified" as const,
      allergens: [{ allergen: "dairy", outcome: "absent" as const, text: "No dairy listed on the label", checkable: false },
        { allergen: "tuna_mercury", outcome: "unknown" as const, checkable: false,
          text: "Unspecified tuna — mercury varies by species. Check the label for the kind, or "
            + "ask your clinician about mercury limits during pregnancy." }] } }] };
    render(capEl({ proposal: withAllergens, slot: "meal-1", portions: {} }));
    hasText("No dairy listed on the label"); hasText(/Unspecified tuna/);
    checkHtml(renderToStaticMarkup(capEl({ proposal: captureProposal, slot: "meal-1", portions: {} })),
      [], ['aria-label="Allergens"']); cleanup();
    render(<AllergenFindingLines findings={[
      { allergen: "peanut", outcome: "unknown", text: HELD_ALLERGEN_TEXT },
      { allergen: "dairy", outcome: "unknown", text: HELD_ALLERGEN_TEXT },
    ]} />);
    [`Peanut: ${HELD_ALLERGEN_TEXT}`, `Dairy: ${HELD_ALLERGEN_TEXT}`].forEach(hasText); cleanup();
    render(<AllergenFindingLines findings={[
      { allergen: "dairy", outcome: "present", text: "Contains dairy" },
      { allergen: "gluten", outcome: "unknown", text: "Check the label for gluten" },
    ]} />);
    ["Contains dairy", "Check the label for gluten"].forEach(hasText);
  });

  it("handles portion follow-ups and marks photo mass estimates without affecting text", () => {
    const onCommit = renderFollow([fItem(0, "turkey sandwich with cheese", 0.4)]);
    const group = screen.getByRole("group", { name: "How much of the turkey sandwich with cheese did you have?" });
    const answers = within(group).getAllByRole("button");
    expect(answers.map((b) => b.textContent)).toEqual(["1 sandwich · 180 g", "1 small sandwich · 120 g"]);
    answers.forEach((b) => expect(b.style.minHeight).toBe("44px")); fireEvent.click(answers[1]);
    expect(within(group).getByRole("button", { name: "1 small sandwich · 120 g" }).getAttribute("aria-pressed")).toBe("true");
    click("Log it");
    expect(onCommit.mock.calls[0][0].items[0]).toMatchObject({ grams: 120, qty: 1, unit: "portion", portionId: 71 }); cleanup();
    renderFollow([fItem(0, "toast", 0.5), fItem(1, "soup", 0.2), fItem(2, "salad", 0.3)]);
    expect(screen.getAllByRole("group").map((g) => g.textContent?.split("?")[0]))
      .toEqual(["How much of the soup did you have", "How much of the salad did you have"]); cleanup();
    const skipped = renderFollow([fItem(0, "bagel", 0.4)]);
    expect(screen.getByRole("group", { name: "How much of the bagel did you have?" })).toBeTruthy();
    click("Log it"); expect(skipped.mock.calls[0][0].items).toEqual({});
    click("Remove"); noText("How much of the bagel did you have?"); cleanup();
    renderFollow([fItem(0, "rice", 0.9), fItem(1, "chicken", 0.3, { qty: 150, unit: "g" })]);
    noRole("group"); noText(/How much of the/); cleanup();
    const onPhoto = vi.fn(); const hi = { ...captureProposal.items[0], confidence: 0.95 };
    const photo = buildDraft({ items: [hi], notes: [] }, [hi], [hi.policy],
      { draftId: captureProposal.draftId, method: "photo", spend: captureProposal.spend }, deterministicSanity);
    render(capEl({ proposal: photo, portions: {} }, { onCommit: onPhoto })); hasText(/Photo portions are estimates/);
    fireEvent.change(screen.getByLabelText("Exact grams of Roast chicken"), { target: { value: "73" } }); click("Log it");
    expect(onPhoto.mock.calls[0][0].items[0]).toMatchObject({ grams: 73, qty: 73, unit: "g", portionId: null }); cleanup();
    render(capEl({ proposal: { ...captureProposal, method: "text" }, portions: {} })); noText(/Photo portions are estimates/);
  });
});
