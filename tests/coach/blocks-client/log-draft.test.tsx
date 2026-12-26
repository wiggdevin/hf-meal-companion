// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import LogDraftBlock from "@/components/coach/blocks/log_draft";
import type { LogDraftBlockContext, LogDraftBlockV1 } from "@/components/coach/blocks";
import { commitLogEntry } from "@/lib/log-commit-client";
import { localDateFor } from "@/lib/log/contract";
import { opIdFor } from "@/lib/log/op-id";
import { bindAccount } from "@/lib/device/account";
import { writeAccountItem } from "@/lib/device/account-storage";
import { deferred } from "@/tests/coach/_w4c1_helpers";
import { barcodeResponse, captureProposal } from "@/tests/coach/editors/fixtures";
import { TEST_USER } from "@/tests/helpers/account";

vi.mock("@/lib/log-commit-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/log-commit-client")>(), commitLogEntry: vi.fn(),
}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const barcodeBlock: LogDraftBlockV1 = {
  kind: "log_draft", v: 1, id: "barcode-block", source: "barcode", localDate: "2026-09-19",
  slot: "meal-2", draft: barcodeResponse, policy: { blocked: false }, status: "pending",
};
const cap = (over: Partial<LogDraftBlockV1> = {}): LogDraftBlockV1 =>
  ({ ...barcodeBlock, source: "capture", method: "photo", draft: captureProposal, ...over });
const mount = (block: LogDraftBlockV1 = barcodeBlock, over: Partial<LogDraftBlockContext> = {}) => (cleanup(),
  render(<LogDraftBlock block={block} ctx={{ tz: "America/Denver", onBlockStatus: vi.fn(),
    onSearchManually: vi.fn(), rerunAsLabel: vi.fn(), ...over }} />).container);
const btn = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const tap = (name: string) => fireEvent.click(btn(name));
const okSave = (id = "entry-1", summary = "Plain rice crackers") => vi.fn().mockResolvedValue({ entryIds: [id], summary });
const submit = async (mock: ReturnType<typeof vi.fn>, times = 1) => {
  tap("Log it");
  await waitFor(() => expect(mock).toHaveBeenCalledTimes(times));
};
const found = (s: string) => screen.findByText(s);
describe("log_draft block", () => {
  it("passes day projection, committed edits, and offers Undo", async () => {
    mount();
    expect(await found("Daily targets unavailable until your profile is complete.")).toBeTruthy();
    const commitBarcode = okSave(), onBlockStatus = vi.fn(), deleteEntry = vi.fn().mockResolvedValue(undefined);
    mount(barcodeBlock, { commitBarcode, onBlockStatus, deleteEntry });
    for (let i = 0; i < 4; i += 1) tap("Increase How many");
    tap("Meal 3");
    await submit(commitBarcode);
    expect([commitBarcode.mock.calls[0][1], Boolean(await found("Logged"))])
      .toMatchObject([{ qty: 2, grams: 60, slot: "meal-3" }, true]);
    expect(onBlockStatus).toHaveBeenCalledWith("barcode-block", "committed", ["entry-1"]);
    tap("Undo");
    await waitFor(() => expect(deleteEntry).toHaveBeenCalledWith("2026-09-19", "entry-1"));
    expect(onBlockStatus).toHaveBeenLastCalledWith("barcode-block", "dismissed", undefined);
    expect([Boolean(screen.getByText("Dismissed")), screen.queryByText("Plain rice crackers"), screen.queryAllByRole("button").length])
      .toEqual([true, null, 0]);
  });
  it("serializes Log it against Dismiss and Search manually while in flight", async () => {
    const saveLog = deferred<{ entryIds: string[]; summary: string }>();
    const commitBarcode = vi.fn(() => saveLog.promise), onBlockStatus = vi.fn(), onSearchManually = vi.fn();
    mount(barcodeBlock, { commitBarcode, onBlockStatus, onSearchManually });
    await submit(commitBarcode);
    expect([btn("Dismiss").disabled, btn("Search manually").disabled]).toEqual([true, true]);
    tap("Dismiss");
    tap("Search manually");
    saveLog.resolve({ entryIds: ["entry-1"], summary: "Plain rice crackers" });
    expect([Boolean(await found("Logged")), onBlockStatus.mock.calls.map((c) => c[1]), onSearchManually.mock.calls.length])
      .toEqual([true, ["committed"], 0]);
    const saveDismiss = deferred<void>(), blockedLog = vi.fn();
    mount(barcodeBlock, { commitBarcode: blockedLog, onBlockStatus: vi.fn(() => saveDismiss.promise) });
    tap("Dismiss");
    expect(btn("Log it").disabled).toBe(true);
    tap("Log it");
    saveDismiss.resolve();
    expect([Boolean(await found("Dismissed")), blockedLog.mock.calls.length]).toEqual([true, 0]);
  });
  it("commits and undoes on one local date with a replay-stable entry id", async () => {
    const commit = vi.mocked(commitLogEntry).mockResolvedValue({ status: "queued" });
    mount();
    await submit(commit);
    const req = commit.mock.calls[0][0];
    expect([req.entry_id, req.local_date, localDateFor(req.eaten_at, req.tz)])
      .toEqual([opIdFor(barcodeBlock.id, undefined), barcodeBlock.localDate, barcodeBlock.localDate]);
    const deleteEntry = vi.fn().mockResolvedValue(undefined);
    mount(barcodeBlock, { deleteEntry });
    await submit(commit, 2);
    expect([commit.mock.calls[1][0].entry_id, commit.mock.calls[1][0].items[0].id]).toEqual([req.entry_id, req.items[0].id]);
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(deleteEntry).toHaveBeenCalledWith(barcodeBlock.localDate, req.entry_id));
  });
  it.each([
    ["dock capture time", { capturedAt: "2026-09-20T01:40:00.000Z" }, {}, "2026-09-20T01:40:00.000Z", "2026-09-19"],
    ["moved timezone", { capturedAt: "2026-09-20T05:30:00.000Z", capturedTz: "America/Denver" },
      { tz: "America/New_York" }, "2026-09-20T05:30:00.000Z", "2026-09-19"],
    ["legacy message time", {}, { messageCreatedAt: "2026-09-19T20:15:00.000Z" }, "2026-09-19T20:15:00.000Z", "2026-09-19"],
  ])("uses %s when committing (F-108)", async (_label, blockOver, ctxOver, eatenAt, localDate) => {
    const commit = vi.mocked(commitLogEntry).mockResolvedValue({ status: "queued" });
    mount({ ...barcodeBlock, ...blockOver }, ctxOver);
    await submit(commit);
    expect(commit.mock.calls[0][0]).toMatchObject({ eaten_at: eatenAt, local_date: localDate });
  });
  it("stays pending on status-save failure, retries without double logging, and enforces policy block", async () => {
    const commitBarcode = okSave();
    const onBlockStatus = vi.fn().mockRejectedValueOnce(new Error("thread write failed")).mockResolvedValueOnce(undefined);
    mount(barcodeBlock, { commitBarcode, onBlockStatus });
    tap("Log it");
    expect([(await screen.findByRole("status")).textContent, screen.queryByText("Logged")])
      .toEqual([expect.stringContaining("card status did not save"), null]);
    tap("Log it");
    expect([Boolean(await found("Logged")), commitBarcode.mock.calls.length, onBlockStatus.mock.calls.length]).toEqual([true, 1, 2]);
    const onSearchManually = vi.fn();
    mount({ ...barcodeBlock, policy: { blocked: true, reason: "category:fruit_pouches" } }, { onSearchManually });
    expect([Boolean(screen.getByText("On your avoid list: fruit pouches")), screen.getAllByRole("button").length]).toEqual([true, 1]);
    tap("Search manually");
    expect(onSearchManually).toHaveBeenCalledWith(expect.objectContaining({ id: "barcode-block" }));
  });
  it("warns about a product that a diet choice blocks and still logs it, as the scanner does", async () => {
    const commitBarcode = okSave(), match = { ...barcodeResponse.match, policy: { verdict: "blocked" as const, reason: "facet:pork" } };
    mount({ ...barcodeBlock, draft: { ...barcodeResponse, match } }, { commitBarcode });
    expect(screen.getByText("Contains pork")).toBeTruthy();
    await submit(commitBarcode);
  });
  it("commits capture edits, real capture client, and lets a blocked line be removed", async () => {
    const commitCapture = okSave("entry-photo", "Roast chicken");
    mount(cap({ id: "capture-commit" }), { commitCapture });
    tap("Increase Grams");
    tap("Meal 3");
    await submit(commitCapture);
    expect(commitCapture.mock.calls[0][1]).toMatchObject({
      items: { 1: { grams: 125, qty: 125, unit: "g", portionId: null } }, slot: "meal-3",
    });
    expect(await screen.findByRole("button", { name: "Undo" })).toBeTruthy();
    const fetchMock = vi.fn(async (_i: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(commitLogEntry).mockImplementation(async (req) => {
      await fetch("/api/log/commit", { method: "POST", body: JSON.stringify(req) });
      return { status: "queued" };
    });
    const real = cap({ id: "capture-real-client" });
    writeAccountItem(bindAccount(TEST_USER), "photo-copies:v1", JSON.stringify([{ draftId: "other", path: "media/u/other.jpg" }, { draftId: captureProposal.draftId, path: "media/u/copy.jpg" }]));
    mount(real);
    await submit(fetchMock);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ entry_id: opIdFor(real.id, undefined),
      method: "photo", draft_id: captureProposal.draftId, thumbnail_path: "media/u/copy.jpg", slot: "meal-2", items: [{ food_ref_id: captureProposal.items[0].foodRefId }] });
    const blockedRef = captureProposal.items[0].foodRefId as string;
    const proposal = { ...captureProposal, items: [
      { ...captureProposal.items[0], policy: { verdict: "blocked" as const, reason: "avoid_list" } },
      { ...captureProposal.items[0], seq: 2, label: "White rice",
        foodRefId: "55555555-5555-4555-8555-555555555555", policy: { verdict: "allowed" as const }, alternatives: [] },
    ] };
    const commitRem = okSave("entry-photo", "White rice");
    mount(cap({ draft: proposal, policy: { blocked: true, blockedItemIds: [blockedRef] } }), { commitCapture: commitRem });
    expect(btn("Log it").disabled).toBe(false);
    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
    await submit(commitRem);
    expect(commitRem.mock.calls[0][1].items).toMatchObject({ 1: { removed: true } });
  });
  it("keeps composer focus, renders dismissed as one line, and degrades photo missing with label rerun", () => {
    const composer = document.createElement("textarea");
    document.body.appendChild(composer);
    composer.focus();
    mount(cap());
    expect(document.activeElement).toBe(composer);
    composer.remove();
    expect([mount(cap({ status: "dismissed" })).textContent, screen.queryAllByRole("button").length]).toEqual(["Dismissed", 0]);
    const rerunAsLabel = vi.fn();
    mount(cap({ id: "capture-block" }), { photoUrl: () => "/expired-photo.jpg", rerunAsLabel });
    fireEvent.error(screen.getByRole("img", { name: "Photo attached" }));
    expect(screen.getByText("Photo attached")).toBeTruthy();
    tap("This was a nutrition label");
    expect([rerunAsLabel.mock.calls.length, screen.queryByRole("button", { name: "This was a nutrition label" })]).toEqual([1, null]);
  });
});
