// @vitest-environment jsdom
/** Food-group confirm on a coach Eats/Avoid card (PR #368). */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocked = vi.hoisted(() => ({ confirm: vi.fn(), pref: vi.fn() }));
vi.mock("@/lib/foods/role-confirm-client", async (o) => ({
  ...(await o<typeof import("@/lib/foods/role-confirm-client")>()), confirmFoodRole: mocked.confirm,
}));
vi.mock("@/lib/foods/prefs-client", () => ({ currentPrefStatus: mocked.pref }));
import CoachActionCard, { type CoachActionStatus } from "@/components/CoachActionCard";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { CoachAction } from "@/lib/coach/actions";
import { btn, findBtn, noBtn, noTxt, txt } from "./shell/_w4c3_dom";
const REF = "3f1b1a2c-0000-4000-8000-0000000000f1";
const REASON = "The food is chiefly the meal's fat source.";
const action = (advice: Record<string, unknown> = {}, name = "Tahini") => ({
  kind: "add_to_eats", actionId: "turn-1", flagged: [], name, foodRefId: REF, catalogFoodRevisionId: 7,
  kcalPer100g: 595, proteinPer100g: 17, carbsPer100g: 21, fatPer100g: 54, verdict: "allowed",
  roleAdvice: { foodRefId: REF, suggestedRole: "fat_source", proposedRole: "fat", currentRole: null,
    reason: REASON, confidence: 0.93, requiresConfirmation: true, ...advice },
}) as unknown as CoachAction;
const card = (a: CoachAction = action(), status: CoachActionStatus = "applied") => render(
  <MotionConfig reducedMotion="always">
    <CoachActionCard action={a} status={status} canUndo onRetry={() => {}} onUndo={() => {}} />
  </MotionConfig>);
const clickUse = async (a?: CoachAction, focusFirst = false) => {
  card(a); const use = await findBtn("Use as fat");
  if (focusFirst) use.focus();
  await act(async () => { fireEvent.click(use); }); return use;
};
beforeEach(() => {
  localStorage.clear(); bindAccount("user-a"); mocked.confirm.mockReset();
  mocked.pref.mockReset().mockResolvedValue({ status: "eats", note: null });
});
afterEach(() => { cleanup(); unbindAccount(); });
describe("role confirm on the coach card", () => {
  it("asks in place with reason and display name once the mirror read answers", async () => {
    let answer!: (value: unknown) => void;
    mocked.pref.mockReturnValueOnce(new Promise((done) => { answer = done; }));
    card(action({}, "tahini")); noTxt("Use Tahini as fat?");
    await act(async () => { answer({ status: "eats", note: null }); });
    txt("Use Tahini as fat?"); txt(REASON); expect(btn("Use as fat")).toBeTruthy(); expect(btn("Keep as is")).toBeTruthy();
  });
  it("names the current group on the keep button", async () => {
    card(action({ currentRole: "carb" })); expect(await findBtn("Keep as carbs")).toBeTruthy();
  });
  it.each([
    ["no confirmation required", action({ requiresConfirmation: false }), "applied"],
    ["no proposed role", action({ proposedRole: null }), "applied"],
    ["list change still applying", action(), "pending"],
  ] as const)("stays hidden with %s", async (_l, a, status) => {
    card(a, status); await act(async () => {}); noTxt("Use Tahini as fat?");
  });
  it("stays hidden when the food already holds the proposed group", async () => {
    mocked.pref.mockResolvedValue({ status: "eats", note: null, role: "fat" });
    card(); await waitFor(() => noTxt("Use Tahini as fat?"));
  });
  it("saves once on double-tap, confirms in the button, and hands focus to Undo", async () => {
    mocked.confirm.mockResolvedValue({ status: "saved", role: "fat" });
    const use = await clickUse();
    expect(mocked.confirm).toHaveBeenCalledWith(expect.objectContaining({
      foodRefId: REF, name: "Tahini", proposedRole: "fat", currentRole: null }));
    await act(async () => { fireEvent.click(use); });
    expect(mocked.confirm).toHaveBeenCalledTimes(1); expect(use.getAttribute("data-status")).toBe("success");
    expect(screen.getAllByRole("status").some((n) => n.textContent === "Saved")).toBe(true);
    noTxt("Could not save the food group."); expect((btn("Keep as is") as HTMLButtonElement).disabled).toBe(true);
    cleanup(); localStorage.clear(); await clickUse(undefined, true);
    await waitFor(() => noTxt("Use Tahini as fat?"), { timeout: 4000 });
    expect(document.activeElement?.textContent).toBe("Undo");
  });
  it("keeps without a write, folds away with focus on Undo, and stays hidden on remount", async () => {
    card(); const keep = await findBtn("Keep as is"); keep.focus(); fireEvent.click(keep);
    expect(mocked.confirm).not.toHaveBeenCalled(); await waitFor(() => noTxt("Use Tahini as fat?"));
    expect(document.activeElement?.textContent).toBe("Undo");
    cleanup(); card(); await act(async () => {}); noTxt("Use Tahini as fat?");
  });
  it("re-reads after a 409 and shows the fresh group in a Notice", async () => {
    mocked.confirm.mockResolvedValueOnce({ status: "changed", fresh: { status: "eats", role: "carb" } });
    const use = await clickUse(); expect(use.getAttribute("data-status")).toBeNull();
    txt("This food's group changed. Check it again."); txt("It is now carbs in Favorites.");
    expect(btn("Keep as carbs")).toBeTruthy(); mocked.confirm.mockResolvedValueOnce({ status: "saved", role: "fat" });
    await act(async () => { fireEvent.click(btn("Use as fat")); });
    expect(mocked.confirm).toHaveBeenLastCalledWith(expect.objectContaining({ currentRole: "carb" }));
  });
  it.each([["no preference row (404)", "no_preference"], ["membership_required (409)", "membership_required"]])(
    "stops offering Use for %s", async (_l, code) => {
      mocked.confirm.mockResolvedValueOnce({ status: "not_member", code, fresh: null });
      await clickUse(action({ currentRole: "carb" }));
      txt("This food isn't in Favorites or Avoids."); noTxt("This food's group changed. Check it again.");
      noBtn("Use as fat"); expect(btn("Keep as is")).toBeTruthy();
    });
  it.each([
    ["still-syncing food", () => mocked.confirm.mockResolvedValueOnce({ status: "not_synced",
      fresh: { status: "eats", role: null } }), null, "This food is still syncing."],
    ["failed save", () => mocked.confirm.mockRejectedValueOnce(new TypeError("Failed to fetch")),
      "error", "Could not save the food group."],
  ])("shows a Notice for %s", async (_l, setup, statusAttr, text) => {
    setup(); const use = await clickUse(); expect(use.getAttribute("data-status")).toBe(statusAttr); txt(text);
  });
});
