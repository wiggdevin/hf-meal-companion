// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DashStart from "@/components/coach/DashStart";
import { SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { LOG_QUEUED_EVENT } from "@/lib/log/pending";
import { bindTestAccount } from "@/tests/coach/shell/_w4c3_shell_harness";

const day = vi.hoisted(() => ({ protein: 40 }));
vi.mock("@/lib/today/resolve-strip-day", () => ({ resolveStripDay: () => ({ slots: [{ eaten: true }], extras: [],
  consumed: { kcal: 500, protein: day.protein, carbs: 40, fat: 10 }, targets: { kcal: 2000, protein: 150, carbs: 200, fat: 70 } }) }));
vi.mock("@/lib/resolve", async (original) => ({ ...await original<typeof import("@/lib/resolve")>(), dayHasPartialNutrition: () => false }));
beforeEach(() => { bindTestAccount(); });
afterEach(cleanup);

it("reads the day again after a sync and after something is logged", () => {
  render(<DashStart empty tz="UTC" send={() => true} disabled={false} />);
  const protein = () => screen.getByRole("button", { name: /^Protein/ }).getAttribute("aria-label") ?? "";
  expect(protein()).toContain("Protein 40 / 150 g");
  for (const [event, eaten] of [[SYNCED_EVENT, 62], [LOG_QUEUED_EVENT, 85]] as const) {
    day.protein = eaten;
    act(() => { window.dispatchEvent(new Event(event)); });
    expect(protein()).toContain(`Protein ${eaten} / 150 g`);
  }
});
