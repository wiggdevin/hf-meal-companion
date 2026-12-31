// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachMessageView } from "@/lib/coach/message-view";
import type { LogDraftBlockV1 } from "@/lib/coach/ui-blocks";
import { btn, click, draftBlock, hasText, noRole, noText } from "@/tests/coach/_w4c1_b3_helpers";
import { deferred } from "@/tests/coach/_w4c1_helpers";
import { captureProposal } from "@/tests/coach/editors/fixtures";

const confirmProfileInstance = vi.fn();
const confirmFoodPreference = vi.fn();
const addAllergens = vi.fn(), loadDiet = vi.fn(), saveDiet = vi.fn();
const seen = vi.hoisted(() => [] as Array<{ block: LogDraftBlockV1; used?: boolean }>);
vi.mock("@/lib/profile/instances-client", () => ({
  confirmProfileInstance: (...a: unknown[]) => confirmProfileInstance(...a),
  confirmFoodPreference: (...a: unknown[]) => confirmFoodPreference(...a),
}));
vi.mock("@/lib/constraints-client", () => ({ addAllergens: (...a: unknown[]) => addAllergens(...a) }));
vi.mock("@/lib/foods/diet-client", () => ({ loadDiet: (...a: unknown[]) => loadDiet(...a), saveDiet: (...a: unknown[]) => saveDiet(...a) }));
vi.mock("@/components/coach/blocks", () => ({
  renderBlock: (block: LogDraftBlockV1, ctx: { rerunAsLabel: () => void; rerunAsLabelUsed?: boolean }) => {
    seen.push({ block, used: ctx.rerunAsLabelUsed });
    return <button type="button" disabled={ctx.rerunAsLabelUsed} onClick={ctx.rerunAsLabel}>This was a nutrition label</button>;
  },
}));
const { bindAccount, unbindAccount } = await import("@/lib/device/account");
const { default: Block } = await import("@/components/coach/blocks/dietary_profile");
const { hydrateDietaryProfileProposal, hydrateFoodPreferenceProposal, hydrateLeaveOut, hydrateNamedAllergies } =
  await import("@/lib/coach/blocks/hydrate-dietary-profile");
const { profileSummary } = await import("@/lib/policy/profiles/catalog-summary");
const { profileDefinition } = await import("@/lib/policy/profiles/catalog");
const { buildProfileInstance } = await import("@/lib/policy/profiles/loader");
const { CoachMessageExtras } = await import("@/components/CoachChat");
const show = (id: string, summary = profileSummary(id)!) =>
  render(<Block block={hydrateDietaryProfileProposal("blk1", summary)} />);
afterEach(() => { cleanup(); seen.length = 0; });
beforeEach(() => {
  confirmProfileInstance.mockReset().mockResolvedValue({ profileId: "vegan", rules: [] });
  confirmFoodPreference.mockReset().mockResolvedValue({ profileId: "food_preferences", rules: [] });
  addAllergens.mockReset().mockResolvedValue(undefined);
  loadDiet.mockReset().mockResolvedValue({ dietPrefs: { flags: ["low_fodmap"] }, rev: 4 }); saveDiet.mockReset().mockResolvedValue({ dietPrefs: null, rev: 5 });
  unbindAccount(); bindAccount("u1");
});

describe("DietaryProfileProposalBlock and label rerun state", () => {
  it("adds what they leave out in one tap: pork to the diet choices, eggs to the allergens", async () => {
    render(<Block block={hydrateLeaveOut("b", ["pork", "egg"])} />);
    await act(async () => click("Yes, add this"));
    await waitFor(() => hasText("Added to your food rules. You can remove it in Foods › Avoids."));
    expect(saveDiet.mock.calls).toEqual([[["low_fodmap", "no_pork"], 4]]);
    expect(addAllergens.mock.calls.map(([names, opts]) => [names, opts.account.userId])).toEqual([[["egg"], "u1"]]);
    expect(confirmProfileInstance).not.toHaveBeenCalled();
  });
  it("saves nothing twice, and nothing over a diet list that it cannot read", async () => {
    loadDiet.mockResolvedValue({ dietPrefs: { flags: ["no_beef"] }, rev: 4 });
    render(<Block block={hydrateLeaveOut("b", ["beef"])} />); await act(async () => click("Yes, add this"));
    await waitFor(() => hasText("Added to your food rules. You can remove it in Foods › Avoids.")); expect(saveDiet).not.toHaveBeenCalled(); cleanup();
    loadDiet.mockResolvedValue({ dietPrefs: { flags: [] }, rev: 4, unreadable: true });
    render(<Block block={hydrateLeaveOut("b", ["beef", "fish"])} />); await act(async () => click("Yes, add this"));
    await waitFor(() => hasText("That did not save. Try again.")); expect([saveDiet.mock.calls, addAllergens.mock.calls]).toEqual([[], []]);
    // The next tap can still save it.
    loadDiet.mockResolvedValue({ dietPrefs: null, rev: 0 }); await act(async () => click("Yes, add this"));
    await waitFor(() => expect(addAllergens).toHaveBeenCalledTimes(1)); expect(saveDiet.mock.calls).toEqual([[["no_beef"], 0]]);
  });
  it("never writes on render or dismiss, and confirms profile allergies only after resolve with vibrate", async () => {
    const vegan = show("vegan");
    expect(confirmProfileInstance).not.toHaveBeenCalled();
    expect(vegan.container.querySelector('[data-block-id="blk1"]')?.getAttribute("style"))
      .toContain("var(--color-feedback-pending)");
    click("Not now"); expect(confirmProfileInstance).not.toHaveBeenCalled(); cleanup();

    const vibrate = vi.fn(() => true);
    Object.defineProperty(window.navigator, "vibrate", { configurable: true, value: vibrate });
    const req = deferred<void>(); confirmProfileInstance.mockReturnValue(req.promise);
    const view = show("allergy_peanut");
    const state = () => view.container.querySelector('[data-block-id="blk1"]')?.getAttribute("data-feedback-state");
    click("Yes, add this"); expect([state(), vibrate.mock.calls.length]).toEqual(["pending", 0]);
    await act(async () => req.resolve()); expect([state(), vibrate.mock.calls.length]).toEqual(["success", 1]);
    const [h, pid, conf] = confirmProfileInstance.mock.calls[0];
    expect([h.userId, pid, conf]).toEqual(["u1", "allergy_peanut", [{ facet: "contains_peanut", confirmed: true }]]);
  });

  it("enforces per-item confirms for halal/g6pd_deficiency, excludes medical facets, and routes preferences", async () => {
    show("halal"); noText("Yes, add this"); hasText("Not now"); click("Confirm pork");
    await waitFor(() => expect(confirmProfileInstance).toHaveBeenCalledTimes(1));
    expect(confirmProfileInstance.mock.calls[0][2]).toEqual([{ facet: "pork", confirmed: true }]);
    await waitFor(() => noRole("button", "Confirm pork")); btn("Confirm alcohol");
    cleanup(); confirmProfileInstance.mockClear();

    show("g6pd_deficiency"); noText("Yes, add this"); hasText(/Your clinician.s advice comes first/); click("Confirm fava bean");
    await waitFor(() => expect(confirmProfileInstance).toHaveBeenCalledTimes(1));
    expect(confirmProfileInstance.mock.calls[0].slice(1)).toEqual(["g6pd_deficiency", [{ facet: "fava_bean", confirmed: true }]]);
    cleanup(); confirmProfileInstance.mockClear();

    show("g6pd_deficiency", { ...profileSummary("g6pd_deficiency")!, items: [
      { facet: "fava_bean", strength: "never" as const, hardBasis: "user_confirmed_safety" as const },
      { facet: "high_sodium", strength: "limit" as const, hardBasis: "user_confirmed_safety" as const },
    ] });
    click("Yes, add this"); await waitFor(() => expect(confirmProfileInstance).toHaveBeenCalledTimes(1));
    expect(confirmProfileInstance.mock.calls[0][2]).toEqual([{ facet: "high_sodium", confirmed: true }]);
    cleanup(); confirmProfileInstance.mockClear();

    render(<Block block={hydrateFoodPreferenceProposal("blk4", { foodName: "cilantro", strength: "avoid" })} />);
    click("Yes, add this"); await waitFor(() => expect(confirmFoodPreference).toHaveBeenCalledTimes(1));
    const [h, food, str] = confirmFoodPreference.mock.calls[0];
    expect([h.userId, food, str]).toEqual(["u1", "cilantro", "avoid"]);
    expect(confirmProfileInstance).not.toHaveBeenCalled(); await waitFor(() => hasText("Added to your profile."));
  });

  it("saves an allergy by name with the allergens of the food rules, one Confirm for each of two", async () => {
    render(<Block block={hydrateNamedAllergies("a1", ["kiwi"], [])} />);
    click("Yes, add this"); await waitFor(() => hasText("Added to your food rules. You can remove it in Foods › Avoids."));
    expect(addAllergens.mock.calls.map(([names, o]) => [names, o.account.userId])).toEqual([[["kiwi"], "u1"]]);
    cleanup(); addAllergens.mockClear();

    render(<Block block={hydrateNamedAllergies("a2", ["tree-nut", "peanut"], [])} />); noText("Yes, add this");
    click("Confirm contains peanut"); await waitFor(() => noRole("button", "Confirm contains peanut")); noText(/^Added to your/);
    addAllergens.mockRejectedValueOnce(new Error("Could not save."));
    click("Confirm contains tree nut"); await waitFor(() => hasText("That did not save. Try again.")); noText(/^Added to your/);
    click("Confirm contains tree nut"); await waitFor(() => hasText(/^Added to your food rules/));
    expect(addAllergens.mock.calls.map(([names]) => names)).toEqual([["peanut"], ["tree-nut"], ["tree-nut"]]);
    expect(confirmProfileInstance).not.toHaveBeenCalled();
  });
  it("shows nothing to confirm on an old card with an empty place", () => {
    expect(show("allergy_other_named").container.textContent).toBe("");
  });

  it("says a saved rule is not on yet when the server keeps it off, and 'Added' only when it is on", async () => {
    const saved = new Map<string, boolean>();
    confirmProfileInstance.mockImplementation(async (_h: unknown, id: string, sent: { facet: string; confirmed: boolean }[]) => {
      for (const c of sent) saved.set(c.facet, c.confirmed);
      return buildProfileInstance(profileDefinition(id)!, { source: "user_stated", confirmedAt: "2026-09-19T16:00:00.000Z",
        confirmations: [...saved].map(([facet, confirmed]) => ({ facet, confirmed })) });
    });
    show("metronidazole"); click("Confirm alcohol");
    await waitFor(() => hasText(/^Saved, but not on yet: alcohol\. .*it blocks no food\.$/)); noText("Added to your profile.");
    cleanup(); saved.clear();

    const disulfiram = show("disulfiram");
    for (const left of [2, 1, 0]) {
      fireEvent.click(disulfiram.getAllByRole("button", { name: /^Confirm / })[0]);
      await waitFor(() => expect(disulfiram.queryAllByRole("button", { name: /^Confirm / })).toHaveLength(left));
    }
    hasText(/^3 rules are saved, but not on yet\./); noText("Added to your profile.");
    cleanup(); saved.clear();

    show("no_alcohol"); click("Confirm alcohol");
    await waitFor(() => hasText("Added to your profile.")); noText(/not on yet/);
  });

  it("keeps the original photo block unchanged and marks its rerun control used", async () => {
    const block = draftBlock("photo-block", captureProposal);
    const user: CoachMessageView = { id: "u1", role: "user", content: "Sent a photo", seq: 1,
      createdAt: "2026-09-19T16:00:00.000Z",
      attachments: [{ kind: "capture", v: 1, method: "photo", mediaPath: "media/user/photo.jpg", localDate: "2026-09-19" }] };
    const assistant: CoachMessageView = { id: "a1", role: "assistant", content: "Check it", seq: 2,
      createdAt: "2026-09-19T16:00:01.000Z", blocks: [block] };
    render(<CoachMessageExtras message={assistant} messages={[user, assistant]} tz="America/Denver"
      onAttachment={vi.fn().mockResolvedValue(true)} onSearchManually={vi.fn()} onBlockStatus={vi.fn()} />);
    const rerun = btn("This was a nutrition label"); click("This was a nutrition label");
    await waitFor(() => expect(seen.at(-1)?.used).toBe(true));
    expect([seen.at(-1)?.block, seen.at(-1)?.block.method, rerun.disabled]).toEqual([block, "photo", true]);
  });
});
