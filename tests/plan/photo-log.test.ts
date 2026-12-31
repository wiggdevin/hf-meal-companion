import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, bindAccount, unbindAccount } from "@/lib/device/account";
import { beginRun, mark, measure, resetTimings, type TimingPath } from "@/lib/timing";

vi.mock("@/lib/capture-client", async (orig) => ({ ...(await orig<typeof import("@/lib/capture-client")>()),
  captureText: vi.fn(), captureMedia: vi.fn(), commitDraft: vi.fn() }));
const { applyEdits, captureMedia, captureText, commitDraft, swapEdit } = await import("@/lib/capture-client");
const { commitPanelDraft, filing, logDescribed, proposeDescribed, proposePlate, scaleDraft } =
  await import("@/lib/plan/photo-log");
const draftOut = { kind: "draft", run: undefined, draft: { draftId: "d1", method: "text",
  items: [{ seq: 0, grams: 150, foodRefId: "ref-1", label: "chicken", policy: { verdict: "allowed" } }] } } as never;
const NOW = new Date("2026-10-03T18:00:00");
const noFetch = (async () => new Response(null, { status: 202 })) as typeof fetch;
afterEach(() => { unbindAccount(); resetTimings(); vi.useRealTimers(); vi.mocked(commitDraft).mockReset(); });

describe("Plan panel photo log", () => {
  it("says that a meal is logged already and where to log it again, and never points at a draft it does not show", async () => {
    const h = bindAccount("user-a");
    vi.mocked(captureText).mockResolvedValueOnce({ kind: "duplicate", message: "You logged this a few minutes ago.", entryId: "e1" })
      .mockResolvedValueOnce({ kind: "duplicate", message: "You just sent this. Here it is again." });
    expect(await logDescribed(h, "two eggs", "meal-2"))
      .toEqual({ ok: false, message: "You logged this a few minutes ago. To log it again, use “Log what you ate”." });
    expect(await proposeDescribed(h, "two eggs", "meal-2")).toEqual({ ok: false, message: "You just sent this. Try again in a moment." });
    expect(commitDraft).not.toHaveBeenCalled();
  });
  it("commits as capture account, detects switches, reviews before commit, scales drafts/swaps and blocks", async () => {
    const h1 = bindAccount("user-a");
    vi.mocked(captureText).mockResolvedValue(draftOut);
    vi.mocked(commitDraft).mockResolvedValue({ status: "ok" } as never);
    expect((await logDescribed(h1, "grilled chicken", "meal-2")).ok).toBe(true);
    expect(vi.mocked(commitDraft).mock.calls[0][2]).toMatchObject({ slot: "meal-2", account: h1 });
    vi.mocked(commitDraft).mockReset();
    const h2 = bindAccount("user-a");
    vi.mocked(captureText).mockImplementationOnce(async () => { bindAccount("user-b"); return draftOut; });
    await expect(logDescribed(h2, "grilled chicken", "meal-2")).rejects.toBeInstanceOf(AccountChanged);
    expect(commitDraft).not.toHaveBeenCalled();
    const h3 = bindAccount("user-a");
    vi.mocked(commitDraft).mockImplementationOnce(async () => { bindAccount("user-b"); return { status: "owned_elsewhere" } as never; });
    await expect(logDescribed(h3, "grilled chicken", "meal-2")).rejects.toBeInstanceOf(AccountChanged);

    vi.mocked(commitDraft).mockReset().mockResolvedValue({ status: "ok" } as never);
    vi.mocked(captureMedia).mockResolvedValue(draftOut);
    const h = bindAccount("user-a");
    const desc = await proposeDescribed(h, "grilled chicken", "meal-2");
    const plate = await proposePlate(h, new Blob(["x"]), "meal-2", 1.5);
    expect([desc.ok && desc.pending.slot, plate.ok && plate.pending.draft.items[0].grams,
      vi.mocked(commitDraft).mock.calls.length]).toEqual(["meal-2", 225, 0]);
    if (!desc.ok) throw new Error("expected a draft");
    expect((await commitPanelDraft(h, desc.pending, { 0: { grams: 90 } })).ok).toBe(true);
    expect(vi.mocked(commitDraft).mock.calls[0].slice(1))
      .toEqual([{ 0: { grams: 90 } }, expect.objectContaining({ slot: "meal-2", account: h })]);
    vi.mocked(commitDraft).mockClear();
    vi.mocked(captureText).mockResolvedValueOnce({ kind: "draft", run: undefined, draft: { draftId: "d2", method: "text",
      items: [{ seq: 0, grams: 30, foodRefId: "ref-2", label: "peanuts", policy: { verdict: "blocked" } }] } } as never);
    const blocked = await proposeDescribed(h, "peanuts", "meal-2");
    if (!blocked.ok) throw new Error("expected a draft");
    expect(await commitPanelDraft(h, blocked.pending, {})).toMatchObject({ ok: false });
    expect(commitDraft).not.toHaveBeenCalled();
    const draft = (draftOut as unknown as { draft: Parameters<typeof scaleDraft>[0] }).draft;
    expect([scaleDraft(draft, 1) === draft, scaleDraft(draft, 0.5).items[0].grams]).toEqual([true, 75]);
    vi.mocked(captureMedia).mockResolvedValueOnce({ kind: "draft", run: undefined, draft: { draftId: "d3", method: "photo",
      items: [{ seq: 0, grams: 100, qty: 1, unit: "cup", portionId: 13, foodRefId: "ref-raw", label: "rice, raw",
        policy: { verdict: "allowed" },
        alternatives: [{ foodRefId: "ref-cooked", label: "rice, cooked", score: 0.5, grams: 80 }] }] } } as never);
    const halved = await proposePlate(h, new Blob(["x"]), "meal-2", 0.5);
    if (!halved.ok) throw new Error("expected a draft");
    const [shown] = applyEdits(halved.pending.draft.items, {});
    expect(shown.grams).toBe(50);
    await commitPanelDraft(h, halved.pending, { 0: swapEdit(shown, shown.alternatives[0]) });
    const [sentDraft, sentEdits] = vi.mocked(commitDraft).mock.calls[0];
    expect(applyEdits(sentDraft.items, sentEdits)[0]).toMatchObject({ foodRefId: "ref-cooked", grams: 40, qty: 40, unit: "g" });
  });

  it("files logs at the right time and closes text/photo propose hops (W065)", async () => {
    expect(filing({ date: "2026-10-03", time: "07:30" }, NOW)).toMatchObject({ localDate: "2026-10-03", eatenAt: NOW });
    const past = filing({ date: "2026-09-23", time: "16:30" }, NOW);
    expect([past.localDate, past.eatenAt.getTime()]).toEqual(["2026-09-23", new Date("2026-09-23T16:30:00").getTime()]);
    expect([filing({ date: "2026-10-05", time: "12:00" }, NOW).eatenAt,
      filing({ date: "2026-09-23", time: "late" }, NOW).eatenAt.getHours()]).toEqual([NOW, 12]);
    for (const [path, propose] of [
      ["text", () => proposeDescribed(bindAccount("user-a"), "grilled chicken", "meal-2")],
      ["photo", () => proposePlate(bindAccount("user-a"), new Blob(["x"]), "meal-2", 1)],
    ] as [TimingPath, () => Promise<{ ok: boolean }>][]) {
      vi.useFakeTimers({ toFake: ["performance", "setTimeout"] });
      const run = beginRun(path); mark(path, "propose", run);
      const out = { kind: "draft", run, draft: { draftId: "d1", method: path,
        items: [{ seq: 0, grams: 150, foodRefId: "ref-1", label: "chicken", policy: { verdict: "allowed" } }] } } as never;
      vi.mocked(path === "text" ? captureText : captureMedia).mockImplementationOnce(async () => {
        vi.advanceTimersByTime(2_000); return out;
      });
      expect((await propose()).ok).toBe(true);
      vi.advanceTimersByTime(25_000); mark(path, "commit", run);
      const ms = Object.fromEntries(measure(path, run, undefined, { fetchImpl: noFetch }).map((r) => [r.step, r.ms]));
      expect([ms.propose, ms["confirm-shown"]]).toEqual([2_000, 25_000]);
      vi.useRealTimers(); resetTimings();
    }
    vi.mocked(captureText).mockResolvedValueOnce({ kind: "error", status: 0, message: "no" } as never);
    expect((await proposeDescribed(bindAccount("user-a"), "x", "meal-2")).ok).toBe(false);
  });
});
