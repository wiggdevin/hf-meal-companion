// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { BarcodeMatch, BarcodeResponse } from "@/lib/barcode/client";
import type { CommitResult } from "@/lib/log-commit-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { attr, btn, qrole, qs, role } from "@/tests/helpers/coloc/components/_helpers-b";

const commit = vi.hoisted(() => ({ result: { status: "queued" } as unknown, calls: [] as unknown[][] }));
vi.mock("@/lib/log-commit-client", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  commitLogEntry: vi.fn(async (...args: unknown[]) => { commit.calls.push(args); return commit.result; }),
}));

const ScanConfirmSheet = (await import("./ScanConfirmSheet")).default;
const MATCH: BarcodeMatch = {
  foodRefId: "11111111-1111-4111-8111-111111111111", catalogFoodId: 12, revisionId: 34,
  description: "Oat bar", brand: "Acme", source: "off", qualityClass: "crowd", qualityFlags: [],
  per100g: { energy_kcal: 400 }, portions: [{ id: 5, description: "1 bar (40 g)", gramWeight: 40, isDefault: true }],
  ingredientsText: "Oats", allergenTags: [], attribution: "Data from Open Food Facts (ODbL)", policy: { verdict: "allowed" },
};
const RESPONSE: BarcodeResponse = { status: "resolved", gtin14: "05000000000000", cached: false, match: MATCH };
const vibrate = vi.fn(() => true);
const clickLog = () => act(async () => { fireEvent.click(btn("Log it")); });
const open = (eatenAt?: Date) => {
  const onLogged = vi.fn();
  render(<ScanConfirmSheet response={RESPONSE} slot="meal-1" eatenAt={eatenAt} onLogged={onLogged} onClose={() => {}} />);
  return onLogged;
};

beforeEach(() => {
  unbindAccount(); bindAccount(TEST_USER); vibrate.mockClear(); commit.calls.length = 0;
  Object.defineProperty(window.navigator, "vibrate", { configurable: true, value: vibrate });
});
afterEach(cleanup);

describe("ScanConfirmSheet", () => {
  it("says it when an FDA report names the barcode, also for a product that the app does not know", () => {
    const recalls = [{ kind: "food" as const, id: RESPONSE.gtin14, identityKey: "", recallNumber: "F-1", reason: "Listeria", classification: "Class I", status: "Ongoing", codeInfo: "Lot 1", reportDate: "2026-10-05", link: "https://api.fda.gov/food/enforcement.json?search=F-1" }];
    const text = (response: BarcodeResponse) => { cleanup(); render(<ScanConfirmSheet response={response} slot="meal-1" onLogged={() => {}} onClose={() => {}} />); return document.body.textContent ?? ""; };
    expect(text(RESPONSE)).not.toContain("FDA");
    for (const response of [{ ...RESPONSE, recalls }, { status: "not_found" as const, gtin14: RESPONSE.gtin14, searchHint: {}, recalls }]) expect(text(response)).toContain("An FDA enforcement report names this product. Check the lot and date on your package.");
    fireEvent.click(btn("Recall report for this barcode")); expect(document.body.textContent).toContain("Reason: Listeria");
  });
  it("confirms saves with haptic and keeps the sheet with an alert on refusal", async () => {
    commit.result = { status: "queued" } satisfies Partial<CommitResult>;
    const okLogged = open(); await clickLog();
    expect([vibrate.mock.calls.length, okLogged.mock.calls.length, qrole("alert")]).toEqual([1, 1, null]);
    cleanup(); vibrate.mockClear();
    commit.result = { status: "owned_elsewhere" };
    const badLogged = open(); await clickLog();
    const alert = role("alert");
    expect([Boolean(qs('button[aria-label="Dismiss notification"]', alert)), (alert.textContent?.length ?? 0) > 0,
      badLogged.mock.calls.length, vibrate.mock.calls.length, (btn("Log it") as HTMLButtonElement).disabled])
      .toEqual([true, true, 0, 0, false]);
  });

  it("files scans on their starting day and stars the food in Favorites", async () => {
    commit.result = { status: "queued" } satisfies Partial<CommitResult>;
    const eatenAt = new Date("2026-10-05T08:30:00");
    open(eatenAt); await clickLog();
    const [req, opts] = commit.calls[0] as [{ local_date: string; eaten_at: string }, { optimistic: { date: string } }];
    expect([req.local_date, new Date(req.eaten_at).getTime(), opts.optimistic.date])
      .toEqual(["2026-10-05", eatenAt.getTime(), "2026-10-05"]);
    cleanup();
    const star = vi.spyOn(await import("@/lib/favorites-client"), "setFavorite").mockResolvedValue(true);
    open();
    const fav = btn("Favourite this food");
    await act(async () => { fireEvent.click(fav); });
    expect(star).toHaveBeenCalledWith("food", MATCH.foodRefId, true, { name: "Oat bar", catalogFoodId: 12, revisionId: 34 });
    expect(attr(fav, "aria-pressed")).toBe("true");
    star.mockRestore();
  });
});
