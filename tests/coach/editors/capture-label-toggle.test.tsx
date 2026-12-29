// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import CaptureDraftEditor from "@/components/coach/editors/CaptureDraftEditor";
import type { ProposeResponse } from "@/lib/capture/types";
import { click, noop } from "@/tests/coach/_w4c1_b3_helpers";
import { captureProposal } from "@/tests/coach/editors/fixtures";

afterEach(cleanup);

it("keeps the picked portion when the label is saved as a food", () => {
  const onCommit = vi.fn();
  const proposal = { ...captureProposal, method: "label", items: [{ ...captureProposal.items[0], portionId: 5, confidence: 0.9 }],
    labelFood: { name: "Test crackers", per100g: {}, allergenTags: [] } } as unknown as ProposeResponse;
  // Both portions weigh the same, so only the id says which one was picked.
  const portions = { 1: [{ id: 5, description: "1 packet", gramWeight: 120 }, { id: 6, description: "4 crackers", gramWeight: 120 }] };
  render(<CaptureDraftEditor draft={{ proposal, portions: portions as never, slot: "meal-1" }}
    onCommit={onCommit} onSearchManually={noop} onDismiss={noop} />);
  click("4 crackers · 120 g"); click("Saving as my food"); click("Save as my food"); click("Log it");
  expect(onCommit.mock.calls[0][0].items[1]).toMatchObject({ portionId: 6, grams: 120 });
});
