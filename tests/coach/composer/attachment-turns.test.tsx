// @vitest-environment jsdom
import { useState, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COACH_DOCK_ATTACH_EVENT, DockIntentReceiver, DockScanReceiver }
  from "@/components/coach/attachments/dock-handoff";
import ScanAttachmentSheet, { SCAN_REFUSED_COPY } from "@/components/coach/attachments/ScanAttachmentSheet";
import type { AttachmentSendOptions } from "@/components/coach/attachments/useAttachmentTurn";
import { CoachMessageExtras } from "@/components/CoachChat";
import CoachShell from "@/components/coach/CoachShell";
import type { CoachAttachment } from "@/lib/coach/attachments";
import { postAttachmentTurn } from "@/lib/coach-client";
import { clearBuilderSession, readBuilderSession, writeBuilderSession } from "@/lib/coach/program-intent";
import type { CoachMessageView } from "@/lib/coach/message-view";
import { keepPhotoCopy, photoCopyFor } from "@/lib/capture/photo-copy";
import { accountHandle, bindAccount, unbindAccount } from "@/lib/device/account";
import { btn, click, draftBlock, hasRole, hasText, noop, noRole } from "@/tests/coach/_w4c1_b3_helpers";
import { jsonRes } from "@/tests/coach/_w4c1_helpers";
import { barcodeResponse, captureProposal } from "@/tests/coach/editors/fixtures";
import { TEST_USER } from "@/tests/helpers/account";

const mocks = vi.hoisted(() => ({
  scan: { current: null as null | Record<string, unknown> }, taken: [] as unknown[], upload: vi.fn(), resize: vi.fn(),
}));
vi.mock("@/components/BarcodeScanSheet", () => ({
  default: ({ onResolved, onClose }: { onResolved: (v: unknown) => unknown; onClose: () => void }) => (
    <div role="dialog" aria-label="Scan">
      <button type="button" onClick={() => { mocks.taken.push(onResolved(mocks.scan.current)); }}>Decode</button>
      <button type="button" onClick={onClose}>Close scan</button>
    </div>
  ),
}));
vi.mock("@/lib/media/resize", () => ({ resizeImage: mocks.resize }));
vi.mock("@/lib/capture-client", async (orig) => ({
  ...await orig<typeof import("@/lib/capture-client")>(), signAndUpload: mocks.upload,
}));

const MEDIA = "media/3f1b1a2c-0000-4000-8000-000000000001/3f1b1a2c-0000-4000-8000-000000000002.jpg";
const FOOD_ID = "3f1b1a2c-0000-4000-8000-000000000011";
const RERUN = "This was a nutrition label";
const resolved = (cached = false) => ({ status: "resolved", gtin14: "00012345678905", cached,
  match: { foodRefId: FOOD_ID, revisionId: 71, description: "Rice crackers" } });
const ambiguous = { status: "ambiguous", gtin14: barcodeResponse.gtin14, cached: false,
  matches: [barcodeResponse.match, { ...barcodeResponse.match, revisionId: 10, description: "Brown rice crackers" }] };
const attach: CoachAttachment = { kind: "barcode", v: 1, gtin14: "00012345678905", foodRefId: FOOD_ID,
  revisionId: "71", localDate: "2026-09-19", scannedAt: "2026-09-19T16:00:00.000Z" };
const shell = (toolbar: (c: { sendAttachment: (a: CoachAttachment, t: string) => Promise<boolean> }) => ReactNode) =>
  render(<CoachShell userId="user-1" threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()} toolbar={toolbar} />);
const dispatchPhoto = (file: File) => act(async () =>
  window.dispatchEvent(new CustomEvent(COACH_DOCK_ATTACH_EVENT, { detail: { kind: "photo", file } })));
function ScanHarness({ onAttachment, onSearchManually }: {
  onAttachment: (a: CoachAttachment, t: string) => void | Promise<boolean>; onSearchManually?: (d: string) => void;
}) {
  const [open, setOpen] = useState(true);
  return <DockScanReceiver open={open} onClose={() => setOpen(false)}
    onAttachment={onAttachment} onSearchManually={onSearchManually} />;
}
function renderExtras(method: "photo" | "label", onAttachment: Parameters<typeof CoachMessageExtras>[0]["onAttachment"]) {
  const user: CoachMessageView = { id: "u", role: "user", seq: 1, createdAt: "2026-09-19T16:00:00.000Z",
    content: method === "photo" ? "Sent a photo" : "Sent a label photo",
    attachments: [{ kind: "capture", v: 1, method, mediaPath: MEDIA, localDate: "2026-09-19" }] };
  const assistant: CoachMessageView = { id: "a", role: "assistant", content: "Check it", seq: 2,
    createdAt: "2026-09-19T16:00:01.000Z", blocks: [draftBlock("b", captureProposal)] };
  render(<CoachMessageExtras message={assistant} messages={[user, assistant]} tz="America/Denver"
    onAttachment={onAttachment} onSearchManually={vi.fn()} onBlockStatus={vi.fn()} />);
}
const openSheet = (onAttachment: (a: CoachAttachment, t: string, o?: AttachmentSendOptions) => Promise<boolean>,
  onClose = vi.fn()) => { render(<ScanAttachmentSheet open onClose={onClose} onAttachment={onAttachment} />); click("Decode");
  return onClose; };
beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); });
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
  mocks.scan.current = null; mocks.taken.length = 0; mocks.upload.mockReset(); mocks.resize.mockReset();
});

describe("coach attachment turns and scan sheet", () => {
  it.each(["answered", "failed"])("keeps the program cards of two new chats apart when a scan is %s after the coach closed", async (how) => {
    const chat = "4f1b1a2c-0000-4000-8000-000000000001", titles = () => [chat, null].map((id) => readBuilderSession(id).source?.title);
    const card = (title: string) => ({ open: true, done: true, undone: false, source: { title } });
    let settle: { go: (r: Response) => void; stop: (e: Error) => void } | null = null;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((go, stop) => { settle = { go, stop }; })));
    clearBuilderSession(); writeBuilderSession(null, card("first"));
    shell((c) => <button type="button" onClick={() => void c.sendAttachment(attach, "Scanned")}>Send scan</button>);
    click("Send scan"); await waitFor(() => expect(settle).not.toBeNull()); cleanup();
    expect(titles()).toEqual([undefined, undefined]);
    if (how === "answered") writeBuilderSession(null, card("second"));
    await act(async () => { if (how === "failed") settle!.stop(new TypeError("Failed to fetch")); else settle!.go(jsonRes({ threadId: chat,
      suggestions: [], actions: [], messages: [], draft: null, deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "" }, timings: { model: 0, ground: 0 } })); });
    await waitFor(() => expect(titles()).toEqual(how === "answered" ? ["first", "second"] : [undefined, "first"])); clearBuilderSession();
  });

  it("posts empty-text barcode attachments and generates messageId for optimistic bubbles", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonRes({ threadId: "4f1b1a2c-0000-4000-8000-000000000001",
      suggestions: [], actions: [], messages: [], draft: null, deflected: false, toolsUsed: [],
      model: { provider: "gemini", modelId: "" }, timings: { model: 0, ground: 0 } }));
    const messageId = "3f1b1a2c-0000-4000-8000-000000000010";
    const attachment: CoachAttachment = { ...attach, slot: "meal-2" };
    await postAttachmentTurn({ threadId: null, messageId, text: "", attachment }, { fetchImpl });
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body)))
      .toMatchObject({ threadId: null, messageId, text: "", attachment });
    const fetchMock = vi.fn().mockReturnValue(new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(crypto, "randomUUID").mockReturnValue("3f1b1a2c-0000-4000-8000-000000000012");
    shell((c) => <button type="button" onClick={() => c.sendAttachment(attach, "Scanned Rice crackers")}>Attach</button>);
    click("Attach"); hasText("Scanned Rice crackers");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)))
      .toMatchObject({ messageId: "3f1b1a2c-0000-4000-8000-000000000012", text: "" });
  });

  it("handles resolved, not-found, ambiguous, and offline barcode scans", async () => {
    const onAttachment = vi.fn();
    mocks.scan.current = resolved(); render(<ScanHarness onAttachment={onAttachment} />); click("Decode");
    expect(onAttachment).toHaveBeenCalledWith(expect.objectContaining({ kind: "barcode", v: 1,
      gtin14: "00012345678905", revisionId: "71" }), "Scanned Rice crackers",
      expect.objectContaining({ onDispatched: expect.any(Function) }));
    cleanup(); onAttachment.mockClear();
    mocks.scan.current = { status: "not_found", gtin14: "00012345678905", searchHint: { name: "Unknown" } };
    render(<ScanHarness onAttachment={onAttachment} onSearchManually={vi.fn()} />); click("Decode");
    hasText(/do not know this barcode/i); click("Search manually");
    hasRole("searchbox", "Search foods"); hasRole("dialog"); expect(onAttachment).not.toHaveBeenCalled();
    cleanup(); onAttachment.mockClear();
    mocks.scan.current = ambiguous; render(<ScanHarness onAttachment={onAttachment} />); click("Decode");
    const choice = btn(/plain rice crackers/i); choice.click(); choice.click();
    expect(onAttachment).toHaveBeenCalledOnce(); cleanup();
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    mocks.scan.current = resolved(true);
    shell((c) => <DockScanReceiver open onClose={noop} onAttachment={c.sendAttachment} />);
    fireEvent(window, new Event("offline")); click("Decode");
    expect(await screen.findByText("Scanned Rice crackers")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
    hasRole("dialog", "Scan"); expect(screen.getAllByText("Scanned Rice crackers")).toHaveLength(1);
  });

  it("uploads dock photos, reruns once as label, retries failures, and refuses non-photo reruns", async () => {
    const onAttachment = vi.fn<Parameters<typeof CoachMessageExtras>[0]["onAttachment"]>();
    mocks.resize.mockResolvedValue(new Blob(["photo"], { type: "image/jpeg" }));
    mocks.upload.mockResolvedValue({ kind: "uploaded", path: MEDIA });
    const file = new File(["source"], "plate.jpg", { type: "image/jpeg" });
    render(<DockIntentReceiver ready onAttachment={onAttachment} />); await dispatchPhoto(file);
    await waitFor(() => expect(onAttachment).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "capture", v: 1, method: "photo", mediaPath: MEDIA }), "Sent a photo"));
    cleanup();
    renderExtras("photo", onAttachment); click(RERUN);
    expect(onAttachment).toHaveBeenLastCalledWith(
      { kind: "capture", v: 1, method: "label", mediaPath: MEDIA, localDate: "2026-09-19" }, "Sent a label photo");
    noRole("button", RERUN); cleanup();
    const retryAttach = vi.fn(); mocks.upload.mockReset();
    mocks.upload.mockResolvedValueOnce({ kind: "failed", outcome: { kind: "error", status: 0, message: "Try again." } })
      .mockResolvedValueOnce({ kind: "uploaded", path: "media/retry/ok.jpg" }).mockResolvedValue({ kind: "uploaded", path: "media/retry/small.jpg" });
    render(<DockIntentReceiver ready onAttachment={retryAttach} />); await dispatchPhoto(file);
    await waitFor(() => hasRole("button", "Try again")); click("Try again");
    await waitFor(() => expect(retryAttach).toHaveBeenCalledWith(
      expect.objectContaining({ mediaPath: "media/retry/ok.jpg" }), "Sent a photo"));
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(3)); cleanup(); // the failed try, the photo, its small copy
    const refused = vi.fn<Parameters<typeof CoachMessageExtras>[0]["onAttachment"]>(); renderExtras("label", refused); click(RERUN);
    expect(refused).not.toHaveBeenCalled(); hasText("Can’t rerun — take the photo again");
  });

  it("keeps a small copy of a photo of a meal for its draft, and none of a label", async () => {
    const h = accountHandle(), draft = "3f1b1a2c-0000-4000-8000-000000000002", file = new File(["source"], "plate.jpg", { type: "image/jpeg" });
    const big = new Blob(["big"]), small = new Blob(["small"]);
    mocks.resize.mockImplementation(async (_f: Blob, o?: { longEdge: number }) => o?.longEdge === 512 ? small : big);
    mocks.upload.mockImplementation(async (_k: string, blob: Blob) => ({ kind: "uploaded", path: blob === small ? "media/u/copy.jpg" : MEDIA }));
    render(<DockIntentReceiver ready onAttachment={vi.fn()} />);
    act(() => { window.dispatchEvent(new CustomEvent(COACH_DOCK_ATTACH_EVENT, { detail: { kind: "label", file } })); });
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    await dispatchPhoto(file);
    await waitFor(() => expect(photoCopyFor(h, draft)).toBe("media/u/copy.jpg"));
    expect(mocks.upload.mock.calls.map(([, blob]) => blob)).toEqual([big, big, small]);
    unbindAccount(); expect(photoCopyFor(bindAccount("22222222-2222-4222-8222-222222222222"), draft)).toBeNull();
  });
  it("drops the copy when the account changes while it uploads, and logs nothing about it", async () => {
    const h = accountHandle(); let done: (v: unknown) => void = () => {};
    mocks.resize.mockResolvedValue(new Blob(["x"])); mocks.upload.mockReturnValue(new Promise((r) => { done = r; }));
    localStorage.clear(); const work = keepPhotoCopy(h, MEDIA, new Blob(["x"]));
    // The upload itself carries the account too, so a photo never goes up under the next one.
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledWith("image", expect.any(Blob), fetch, { account: h }));
    unbindAccount(); bindAccount("22222222-2222-4222-8222-222222222222"); done({ kind: "uploaded", path: "media/u/copy.jpg" });
    await work; expect(localStorage).toHaveLength(0);
  });

  it("closes scan sheet on dispatch, returns false on refusal, announces refused choices, and marks pending", async () => {
    mocks.scan.current = resolved(true);
    expect(openSheet((_a, _t, opts) => { opts?.onDispatched?.(); return new Promise<boolean>(() => {}); }))
      .toHaveBeenCalledOnce(); cleanup(); mocks.taken.length = 0;
    const c2 = openSheet(async () => false);
    await expect(mocks.taken[0]).resolves.toBe(false); expect(c2).not.toHaveBeenCalled(); cleanup();
    mocks.scan.current = ambiguous; const refuse = vi.fn(async () => false); openSheet(refuse);
    const row = btn(/plain rice crackers/i); fireEvent.click(row);
    expect(await screen.findByText(SCAN_REFUSED_COPY)).toBeTruthy();
    await waitFor(() => expect(row.disabled).toBe(false));
    fireEvent.click(row); await waitFor(() => expect(refuse).toHaveBeenCalledTimes(2)); cleanup();
    openSheet(() => new Promise<boolean>(() => {}));
    const pending = btn(/plain rice crackers/i); fireEvent.click(pending);
    hasText("Sending…"); expect(pending.disabled).toBe(true);
  });
});
