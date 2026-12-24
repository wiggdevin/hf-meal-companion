// @vitest-environment jsdom
/** TasteChipsCard UI contract (Phase 18 W5b-2) and cross-device settings mirror sync (W103). */
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocked = vi.hoisted(() => ({ confirm: vi.fn(), undo: vi.fn(), mintCount: 0 }));
vi.mock("@/lib/profile/taste-confirm-client", async (o) => ({
  ...(await o<typeof import("@/lib/profile/taste-confirm-client")>()),
  confirmTasteChips: mocked.confirm, undoTasteChips: mocked.undo,
  newTasteActionId: () => `minted-action-id-${mocked.mintCount += 1}`,
}));
import TasteChipsCard from "@/components/coach/TasteChipsCard";
import { writeStoredTasteChips } from "@/components/coach/taste-chips-storage";
import { CoachMessageExtras } from "@/components/CoachChat";
import type { TasteChipsProposal } from "@/lib/coach/taste-chips-card";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { CuisineKey } from "@/lib/profile/cuisines";
import type { TasteDislike } from "@/lib/profile/taste";
import { loadStore, resetStoreCache, saveStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { ProfileDietPrefs } from "@/lib/sync/user-settings";
import { actTap, btn, findTxt, noBtn, noTxt, resetFns, tap, txt } from "./shell/_w4c3_dom";
const [MESSAGE, ADD, ADDED] = ["3f1b1a2c-0000-4000-8000-0000000000aa", "Add to my taste preferences",
  "Added to your taste preferences"];
const [SOFT, LATIN, NONE] = [["t:soft"], ["latin_american"], [] as string[]];
const [DONE_AT, ALREADY_UNDONE] = ["2026-10-05T13:00:00Z", "This was already undone."];
const card: TasteChipsProposal = { kind: "taste_chips_proposal", v: 1, id: "proposal-1",
  dislikes: [{ key: "t:soft", label: "Soft textures", p: 0.9 }],
  cuisines: [{ key: "latin_american", label: "Latin American", p: 0.85 }] };
const pair = (dislikes = NONE, cuisines = NONE) => ({ dislikes, cuisines });
const C = (over: Record<string, unknown> = {}) => ({ ok: true as const, result: {
  status: "applied" as const, actionId: "minted-action-id", added: pair(SOFT, LATIN),
  present: pair(), capped: pair(), undoneAt: null, settings: {}, ...over } });
const U = (over: Record<string, unknown> = {}) => ({ ok: true as const, result: {
  status: "undone" as const, actionId: "minted-action-id", removed: pair(SOFT, LATIN),
  gone: pair(), undoneAt: DONE_AT, settings: {}, ...over } });
const renderCard = (p = card) => render(<TasteChipsCard card={p} messageId={MESSAGE} />);
const resetCardState = () => {
  cleanup(); localStorage.clear(); resetStoreCache(); bindAccount("user-a");
  resetFns(mocked.confirm, mocked.undo); mocked.mintCount = 0;
};
const pulled = (dislikes: string[], cuisines: string[]) => {
  const s = loadStore();
  saveStore({ ...s, settings: { ...s.settings,
    dietPrefs: { ...(s.settings.dietPrefs ?? { flags: [] }), taste: { dislikes: dislikes as TasteDislike[] } } as ProfileDietPrefs,
    cuisines: cuisines as CuisineKey[] } }, { silent: true });
};
const syncPass = () => act(() => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
const pressed = (name: string) => btn(name).getAttribute("aria-pressed");
beforeEach(resetCardState); afterEach(() => { cleanup(); unbindAccount(); });
describe("the coach taste-chip confirm card", () => {
  it("starts idle and pre-selected with nothing written, never implies removal, and disables with none picked", () => {
    renderCard(); expect([pressed("Soft textures"), pressed("Latin American")]).toEqual(["true", "true"]);
    txt(/never takes a food off the table/); tap("Soft textures"); tap("Latin American");
    expect((btn(ADD) as HTMLButtonElement).disabled).toBe(true); expect(mocked.confirm).not.toHaveBeenCalled();
  });
  it("confirms selected chips (applied) with one action id, offers Undo, and survives remount", async () => {
    mocked.confirm.mockResolvedValueOnce(C({ added: pair(SOFT) }));
    renderCard(); tap("Latin American"); await actTap(ADD);
    expect(mocked.confirm).toHaveBeenCalledWith(expect.objectContaining({
      actionId: "minted-action-id-1", dislikes: SOFT, cuisines: [],
      coach: { messageId: MESSAGE, proposalId: "proposal-1" } }), expect.anything());
    await findTxt(ADDED); cleanup(); renderCard(); txt(ADDED); expect(btn("Undo")).toBeTruthy();
  });
  it("says offline honestly and keeps picks selected", async () => {
    mocked.confirm.mockResolvedValueOnce({ ok: false, reason: "offline" });
    renderCard(); await actTap(ADD);
    await findTxt("No connection. Tap Add again once you're back online.");
    expect(pressed("Soft textures")).toBe("true"); expect(btn(ADD)).toBeTruthy();
  });
  it("reuses retry id and order on toggle round-trip; mints fresh id after refused pick + change", async () => {
    const two: TasteChipsProposal = { ...card,
      dislikes: [{ key: "t:soft", label: "Soft textures", p: 0.9 }, { key: "f:mushroom", label: "Mushrooms", p: 0.88 }] };
    mocked.confirm.mockResolvedValueOnce({ ok: false, reason: "retry", message: "No connection. Try again." })
      .mockResolvedValueOnce(C({ added: pair(["t:soft", "f:mushroom"], LATIN) }));
    renderCard(two); await actTap(ADD); const first = mocked.confirm.mock.calls[0][0];
    expect(first.dislikes).toEqual(["t:soft", "f:mushroom"]); await findTxt("No connection. Try again.");
    tap("Soft textures"); tap("Soft textures"); await actTap(ADD);
    expect(mocked.confirm.mock.calls[1][0].actionId).toBe(first.actionId);
    expect(mocked.confirm.mock.calls[1][0].dislikes).toEqual(first.dislikes); resetCardState();
    mocked.confirm.mockResolvedValueOnce({ ok: false, reason: "refused", status: 422,
      code: "chip_not_proposed", message: "That pick is no longer offered here." })
      .mockResolvedValueOnce(C({ added: pair(NONE, LATIN) }));
    renderCard(); await actTap(ADD); await findTxt("That pick is no longer offered here.");
    tap("Soft textures"); await actTap(ADD);
    expect(mocked.confirm.mock.calls[0][0].actionId).not.toBe(mocked.confirm.mock.calls[1][0].actionId);
  });
  it.each([
    ["capped", C({ added: pair(), capped: pair(SOFT, LATIN) }),
      "Could not add — your taste preferences are full", [], ["Already in your taste preferences"]],
    ["replayed after closed", C({ status: "existing", undoneAt: DONE_AT }), "Already undone", [ALREADY_UNDONE], [ADDED]],
    ["replayed empty closed", C({ status: "existing", added: pair(), present: pair(SOFT, LATIN), undoneAt: DONE_AT }),
      "Nothing to undo", ["Nothing was added, so there was nothing to undo."], ["Already undone"]],
    ["already present", C({ status: "existing", added: pair(), present: pair(SOFT, LATIN) }),
      "Already in your taste preferences", ["Soft textures", "Latin American"], []],
    ["mixed present+capped", C({ added: pair(), present: pair(SOFT), capped: pair(NONE, LATIN) }),
      "Some were already saved; others couldn't fit", ["Soft textures", "Latin American"], []],
  ])("confirm landing state: %s", async (_l, response, heading, present, absent) => {
    mocked.confirm.mockResolvedValueOnce(response); renderCard(); await actTap(ADD); await findTxt(heading);
    for (const s of present) txt(s);
    for (const s of absent) noTxt(s);
    noBtn("Undo");
  });
  it.each([
    ["fresh removal", U({ settings: { rev: 9 } }), "Removed from your taste preferences", null, []],
    ["first undo that removed nothing", U({ removed: pair(), gone: pair(SOFT, LATIN) }),
      "Nothing to undo", "Those had already changed in your settings, so Undo made no change.", ["Already undone"]],
    ["already_undone with empty removed", U({ status: "already_undone", removed: pair(), gone: pair(SOFT, LATIN) }),
      ALREADY_UNDONE, null, []],
    ["already_undone repeating removed keys", U({ status: "already_undone" }),
      "Already undone", ALREADY_UNDONE, ["Removed from your taste preferences"]],
  ])("undo response: %s", async (_l, response, heading, detail, absent) => {
    mocked.confirm.mockResolvedValueOnce(C()); mocked.undo.mockResolvedValueOnce(response);
    renderCard(); await actTap(ADD); await findTxt(ADDED); await actTap("Undo");
    expect(mocked.undo).toHaveBeenCalledWith("minted-action-id-1", expect.anything()); await findTxt(heading);
    if (detail) txt(detail);
    for (const s of absent) noTxt(s);
    noBtn("Undo");
  });
  it("discards a late confirm when storage resolved another action, and refreshes on sync", async () => {
    let resolveFirst!: (v: unknown) => void;
    mocked.confirm.mockReturnValueOnce(new Promise((r) => { resolveFirst = r; }));
    renderCard(); tap(ADD); await waitFor(() => expect(mocked.confirm).toHaveBeenCalledTimes(1));
    writeStoredTasteChips(bindAccount("user-a"), "proposal-1",
      { actionId: "someone-elses-action", dislikes: SOFT, cuisines: [], status: "applied" });
    resolveFirst(C({ actionId: "minted-action-id-1" })); await waitFor(() => expect(btn("Undo")).toBeTruthy());
    noBtn("Latin American"); expect(mocked.undo).not.toHaveBeenCalled(); resetCardState();
    mocked.confirm.mockResolvedValueOnce(C()); renderCard(); await actTap(ADD); await findTxt(ADDED);
    writeStoredTasteChips(bindAccount("user-a"), "proposal-1",
      { actionId: "minted-action-id-1", dislikes: [], cuisines: [], status: "undone", noop: "repeat" });
    syncPass(); await findTxt("Already undone");
  });
  it("preserves a lost attempt's exact action id and picks across a remount", async () => {
    let resolveFirst!: (v: unknown) => void;
    mocked.confirm.mockReturnValueOnce(new Promise((r) => { resolveFirst = r; }));
    const { unmount } = renderCard(); tap("Latin American"); await actTap(ADD);
    const first = mocked.confirm.mock.calls[0][0]; expect(first).toMatchObject({ dislikes: SOFT, cuisines: [] });
    unmount(); renderCard(); expect([pressed("Soft textures"), pressed("Latin American")]).toEqual(["true", "false"]);
    mocked.confirm.mockResolvedValueOnce(C({ added: pair(SOFT) })); await actTap(ADD);
    expect(mocked.confirm.mock.calls[1][0].actionId).toBe(first.actionId);
    expect(mocked.confirm.mock.calls[1][0]).toMatchObject({ dislikes: SOFT, cuisines: [] });
    resolveFirst({ ok: false, reason: "retry", message: "stale" });
  });
});
describe("the taste-chip card re-reads pulled settings (W103)", () => {
  it.each([
    ["rests saved when another device saved all", true],
    ["hides Undo after remote Undo", false],
  ] as const)("W103 mirror sync: %s", async (_l, idle) => {
    if (idle) {
      renderCard(); expect(btn(ADD)).toBeTruthy(); pulled(SOFT, LATIN); syncPass();
      txt("Already in your taste preferences"); noBtn(ADD); expect(mocked.confirm).not.toHaveBeenCalled(); return;
    }
    mocked.confirm.mockImplementationOnce(async () => {
      pulled(SOFT, LATIN); window.dispatchEvent(new Event(SYNCED_EVENT)); return C();
    });
    renderCard(); await actTap(ADD); await findTxt(ADDED); syncPass(); expect(btn("Undo")).toBeTruthy();
    pulled([], []); syncPass(); txt("No longer in your taste preferences"); noBtn("Undo");
    expect(mocked.undo).not.toHaveBeenCalled(); resetCardState();
    mocked.confirm.mockResolvedValueOnce(C({ added: pair(SOFT) }));
    renderCard(); await actTap(ADD); syncPass(); expect(btn("Undo")).toBeTruthy();
  });
  it("keeps a chip the person took out when a sync pass ends before Add", async () => {
    mocked.confirm.mockResolvedValueOnce(C({ added: pair(NONE, LATIN) }));
    renderCard(); tap("Soft textures"); syncPass();
    expect([pressed("Soft textures"), pressed("Latin American")]).toEqual(["false", "true"]);
    await actTap(ADD);
    expect(mocked.confirm.mock.calls[0][0]).toMatchObject({ dislikes: [], cuisines: LATIN });
  });
  it("sends only chips another device has not saved", async () => {
    mocked.confirm.mockResolvedValueOnce(C({ added: pair(NONE, LATIN) }));
    renderCard(); pulled(SOFT, []); syncPass();
    expect((btn("Soft textures (saved)") as HTMLButtonElement).disabled).toBe(true); await actTap(ADD);
    expect(mocked.confirm).toHaveBeenCalledWith(expect.objectContaining({ dislikes: [], cuisines: LATIN }), expect.anything());
  });
  it("lost-answer retry resends same picks under same id even once mirror holds them", async () => {
    writeStoredTasteChips(bindAccount("user-a"), "proposal-1",
      { actionId: "sent-action-id", dislikes: SOFT, cuisines: LATIN, status: "pending" });
    mocked.confirm.mockResolvedValueOnce(C({ status: "existing", actionId: "sent-action-id" }));
    renderCard(); pulled(SOFT, LATIN); syncPass(); noTxt("Already in your taste preferences"); await actTap(ADD);
    expect(mocked.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ actionId: "sent-action-id", dislikes: SOFT, cuisines: LATIN }), expect.anything());
    await waitFor(() => expect(btn("Undo")).toBeTruthy());
  });
});
it("TASTE_CHIPS_ENABLED off: renders nothing taste-related without tasteChips", () => {
  const { container } = render(<CoachMessageExtras
    message={{ id: "reply-1", role: "assistant", content: "Sounds good.", seq: 2, createdAt: "2026-09-20T12:01:00Z" }}
    messages={[]} tz="UTC" onAttachment={vi.fn()} onSearchManually={vi.fn()} onBlockStatus={vi.fn()} />);
  expect(container.innerHTML).toBe(""); noTxt(/taste preferences/i);
});
