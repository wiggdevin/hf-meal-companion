// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import TasteChipsField, { TASTE_PICK_MAX } from "@/components/profile/TasteChipsField";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { TasteSuggestion } from "@/lib/profile/taste-chips";
import type { TasteConfirmResult, TasteUndoResult } from "@/lib/profile/taste-confirm";
type Answer = { ok: true; suggestion: TasteSuggestion } | { ok: false; reason: "disabled" | "failed" };
const lib = vi.hoisted(() => ({
  request: vi.fn<(text: string) => Promise<Answer>>(),
  enabled: vi.fn<() => Promise<"enabled" | "disabled" | "unknown">>(async () => "enabled"),
  confirm: vi.fn(), undo: vi.fn(), nextActionId: vi.fn(() => "action-1"),
}));
vi.mock("@/lib/profile/prefs-client", () => ({ requestTasteChips: lib.request }));
vi.mock("@/lib/profile/taste-enabled-client", () => ({ readTasteChipsEnabled: lib.enabled }));
vi.mock("@/lib/profile/taste-confirm-client", () => ({
  confirmTasteChips: lib.confirm, undoTasteChips: lib.undo, newTasteActionId: lib.nextActionId,
}));
const LABEL = "A taste, in your own words";
const HEAD = "Any taste you want to add?";
const SEND: Extract<TasteSuggestion, { route: "send" }> = {
  route: "send", jev: true, likes: [{ key: "f:Salmon", label: "Salmon", p: 0.95 }],
  dislikes: [{ key: "f:Okra", label: "Okra", p: 0.9 }, { key: "t:slimy", label: "Slimy textures", p: 0.85 }],
  cuisines: [{ key: "latin_american", label: "Mexican and Latin American", p: 0.88 }],
};
const NO_JEV: TasteSuggestion = { route: "send", jev: false, likes: [], dislikes: [], cuisines: [] };
const NOT_SYNCED = {
  ok: false as const, reason: "refused" as const, status: 409, code: "settings_not_synced",
  message: "Your settings have not reached the server yet. Try again after it syncs.",
};
const okConfirm = (over: Partial<TasteConfirmResult> = {}) => ({
  ok: true as const, result: { status: "applied", actionId: "action-1", added: { dislikes: ["f:Okra"], cuisines: [] },
    present: { dislikes: [], cuisines: [] }, capped: { dislikes: [], cuisines: [] }, undoneAt: null, settings: {},
    ...over } satisfies TasteConfirmResult,
});
const okUndo = (): { ok: true; result: TasteUndoResult } => ({
  ok: true, result: { status: "undone", actionId: "action-1", removed: { dislikes: ["f:Okra"], cuisines: [] },
    gone: { dislikes: [], cuisines: [] }, undoneAt: "2026-10-06T00:00:00.000Z", settings: {} },
});
const btn = (n: string) => screen.getByRole("button", { name: n });
const tap = async (n: string) => fireEvent.click(await screen.findByRole("button", { name: n }));
const see = async (t: string | RegExp) => expect(await screen.findByText(t)).toBeTruthy();
const noBtn = (n: string) => expect(screen.queryByRole("button", { name: n })).toBeNull();
const noTxt = (t: string | RegExp) => expect(screen.queryByText(t)).toBeNull();
const confirmCalls = (n: number) => waitFor(() => expect(lib.confirm).toHaveBeenCalledTimes(n));
const renderReady = async (src: "settings" | "onboarding" = "settings") => {
  const v = render(<TasteChipsField source={src} />); await screen.findByLabelText(LABEL); return v;
};
const blur = async (value: string) => {
  const el = screen.getByLabelText(LABEL);
  fireEvent.change(el, { target: { value } }); fireEvent.blur(el);
  await waitFor(() => expect(lib.request).toHaveBeenCalled());
};
const open = async (src: "settings" | "onboarding" = "settings", s: TasteSuggestion = SEND, txt = "okra") => {
  lib.request.mockResolvedValue({ ok: true, suggestion: s });
  const v = await renderReady(src); await blur(txt); return v;
};
const pickSend = async (names = ["Okra"], src: "settings" | "onboarding" = "settings", s: TasteSuggestion = SEND) => {
  await open(src, s, "okra and tex-mex");
  for (const n of names) await tap(n);
  fireEvent.click(btn("Confirm"));
};
const flush = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => {
  cleanup();
  lib.request.mockReset(); lib.confirm.mockReset(); lib.undo.mockReset();
  lib.enabled.mockReset().mockResolvedValue("enabled");
  lib.nextActionId.mockReset().mockReturnValue("action-1");
});
describe("TasteChipsField", () => {
  it("gates field and heading on enabled probe", async () => {
    let resolve!: (v: "enabled") => void;
    lib.enabled.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    const { container } = render(<TasteChipsField source="onboarding" heading={HEAD} />);
    expect([container.innerHTML, screen.queryByText(HEAD)]).toEqual(["", null]);
    resolve("enabled"); await see(HEAD);
    expect([Boolean(screen.getByLabelText(LABEL)), lib.request.mock.calls.length, lib.confirm.mock.calls.length])
      .toEqual([true, 0, 0]);
  });
  it.each(["disabled", "unknown", "reject"] as const)("stays hidden when probe is %s", async (mode) => {
    if (mode === "reject") lib.enabled.mockRejectedValueOnce(new Error("account changed"));
    else lib.enabled.mockResolvedValueOnce(mode);
    const { container } = render(<TasteChipsField source="onboarding" heading={HEAD} />);
    await waitFor(() => expect(lib.enabled).toHaveBeenCalled()); await flush();
    expect([container.innerHTML, screen.queryByText(HEAD)]).toEqual(["", null]);
  });
  it("routes local rule hints without confirming, hides likes, and caps picks", async () => {
    await open("onboarding", { route: "local", reason: "rules", offer: "rule_editor" }, "allergic to peanuts");
    expect((await screen.findByRole("status")).textContent).toContain("food rule");
    expect(lib.confirm).not.toHaveBeenCalled();
    cleanup();
    await open("settings", { ...SEND, dislikes: [...SEND.dislikes, { key: "t:bitter", label: "Bitter flavors", p: 0.9 }] });
    noBtn("Salmon");
    for (const n of ["Okra", "Slimy textures", "Bitter flavors"]) await tap(n);
    expect(screen.getByText(`${TASTE_PICK_MAX} of ${TASTE_PICK_MAX} picked`)).toBeTruthy();
    const fourth = btn("Mexican and Latin American");
    expect(fourth.hasAttribute("disabled")).toBe(true);
    fireEvent.click(fourth);
    expect(screen.getByText(`${TASTE_PICK_MAX} of ${TASTE_PICK_MAX} picked`)).toBeTruthy();
  });
  it("confirms selected chips once with Undo, and hides Undo when nothing was added", async () => {
    lib.confirm.mockResolvedValueOnce(okConfirm()); lib.undo.mockResolvedValueOnce(okUndo());
    await open("onboarding", SEND, "okra and tex-mex");
    await tap("Okra"); await tap("Mexican and Latin American");
    expect(lib.confirm).not.toHaveBeenCalled();
    fireEvent.click(btn("Confirm")); await confirmCalls(1);
    expect(lib.confirm.mock.calls[0][0]).toEqual({
      actionId: "action-1", source: "onboarding", dislikes: ["f:Okra"], cuisines: ["latin_american"],
    });
    await see("Saved."); await tap("Undo");
    await waitFor(() => expect(lib.undo).toHaveBeenCalledWith("action-1"));
    await see("Removed."); cleanup();
    lib.confirm.mockResolvedValueOnce(okConfirm({
      added: { dislikes: [], cuisines: [] }, present: { dislikes: ["f:Okra"], cuisines: [] },
      capped: { dislikes: [], cuisines: ["latin_american"] },
    }));
    await pickSend(["Okra", "Mexican and Latin American"]);
    await see(/1 wasn't added — the limit is reached\./); noBtn("Undo");
  });
  it.each([
    ["offline", { ok: false, reason: "offline" }, "This waits for a connection."],
    ["refused", { ok: false, reason: "refused", status: 422, code: "chip_not_proposed",
      message: "That chip wasn't offered." }, "That chip wasn't offered."],
  ])("surfaces %s honestly and keeps selection", async (_label, res, msg) => {
    lib.confirm.mockResolvedValueOnce(res); await pickSend();
    await see(msg); expect(btn("Okra").getAttribute("aria-pressed")).toBe("true");
  });
  it("reuses actionId on retry, mints new id after pick change, and pauses toggles in flight", async () => {
    lib.confirm.mockResolvedValueOnce({ ok: false, reason: "retry", message: "No connection. Try again." })
      .mockResolvedValueOnce(okConfirm());
    await pickSend(); await see("No connection. Try again.");
    fireEvent.click(btn("Confirm")); await confirmCalls(2);
    expect(lib.confirm.mock.calls[0][0].actionId).toBe(lib.confirm.mock.calls[1][0].actionId);
    cleanup(); lib.confirm.mockReset();
    lib.nextActionId.mockReturnValueOnce("action-1").mockReturnValueOnce("action-2");
    lib.confirm.mockResolvedValue({ ok: false, reason: "refused", status: 422, code: "chip_not_proposed",
      message: "That chip wasn't offered." });
    await pickSend(); await see("That chip wasn't offered.");
    await tap("Okra"); await tap("Mexican and Latin American");
    fireEvent.click(btn("Confirm")); await confirmCalls(2);
    expect(lib.confirm.mock.calls[0][0].actionId).not.toBe(lib.confirm.mock.calls[1][0].actionId);
    cleanup();
    let resolve!: (v: unknown) => void;
    lib.confirm.mockReset().mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    await pickSend(); await confirmCalls(1);
    const mex = btn("Mexican and Latin American");
    expect(mex.hasAttribute("disabled")).toBe(true);
    fireEvent.click(mex); resolve(okConfirm());
    await waitFor(() => expect(mex.hasAttribute("disabled")).toBe(false));
    expect(mex.getAttribute("aria-pressed")).toBe("false");
  });
  it("submits on Enter, recovers from failure, hides on disabled, and ignores stale replies", async () => {
    lib.request.mockResolvedValueOnce({ ok: false, reason: "failed" });
    await renderReady();
    const field = screen.getByLabelText(LABEL) as HTMLInputElement;
    expect(field.getAttribute("enterkeyhint")).toBe("done");
    field.focus(); fireEvent.change(field, { target: { value: "okra" } }); fireEvent.keyDown(field, { key: "Enter" });
    await see("No suggestions right now.");
    lib.request.mockResolvedValueOnce({ ok: false, reason: "failed" }).mockResolvedValueOnce({ ok: true, suggestion: SEND });
    await tap("Try again"); await waitFor(() => expect(lib.request).toHaveBeenCalledTimes(2));
    await blur("okra and tex-mex"); await screen.findByRole("button", { name: "Okra" });
    noTxt("No suggestions right now."); cleanup();
    lib.request.mockResolvedValueOnce({ ok: false, reason: "disabled" });
    const view = await renderReady(); await blur("anything");
    await waitFor(() => expect(view.container.innerHTML).toBe("")); cleanup();
    let resolve!: (v: Answer) => void;
    lib.request.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    await renderReady();
    const box = screen.getByLabelText(LABEL);
    fireEvent.change(box, { target: { value: "okra" } }); fireEvent.blur(box);
    fireEvent.change(box, { target: { value: "" } }); fireEvent.blur(box);
    resolve({ ok: true, suggestion: SEND }); await flush();
    noBtn("Okra"); expect(screen.getByLabelText(LABEL)).toBeTruthy();
  });
  describe("settings_not_synced manual retry", () => {
    afterEach(unbindAccount);
    it.each(["onboarding", "settings"] as const)("never auto-retries 409 in %s", async (src) => {
      bindAccount(`user-${src}`); lib.confirm.mockResolvedValue(NOT_SYNCED);
      await pickSend(["Okra"], src); await see(NOT_SYNCED.message);
      expect(lib.confirm).toHaveBeenCalledTimes(1);
    });
    it("resends repeatedly via Try again with the same actionId until saved", async () => {
      bindAccount("user-onboarding");
      lib.confirm.mockResolvedValueOnce(NOT_SYNCED).mockResolvedValueOnce(NOT_SYNCED).mockResolvedValueOnce(okConfirm());
      await pickSend(["Okra"], "onboarding"); await confirmCalls(1);
      await tap("Try again"); await confirmCalls(2);
      await tap("Try again"); await confirmCalls(3);
      const ids = lib.confirm.mock.calls.map((c: unknown[]) => (c[0] as { actionId: string }).actionId);
      expect([new Set(ids).size, Boolean(await screen.findByText("Saved."))]).toEqual([1, true]);
    });
  });
  it("shows and confirms preset picks on jev:false, hides presets when jev:true", async () => {
    lib.confirm.mockResolvedValueOnce(okConfirm({ added: { dislikes: ["t:spicy_hot"], cuisines: [] } }));
    await open("settings", NO_JEV, "unclassified"); await see(/pick any that fit instead/);
    expect(btn("American")).toBeTruthy(); noTxt("Nothing to suggest from that yet.");
    await tap("Spicy heat"); fireEvent.click(btn("Confirm"));
    await waitFor(() => expect(lib.confirm).toHaveBeenCalledWith(expect.objectContaining({ dislikes: ["t:spicy_hot"] })));
    cleanup();
    await open("settings", SEND, "okra and tex-mex");
    await screen.findByRole("button", { name: "Okra" }); noTxt(/pick any that fit instead/);
  });
});
