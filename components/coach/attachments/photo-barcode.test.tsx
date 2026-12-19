// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { barcodeInPhoto } from "@/components/coach/attachments/photo-barcode";
import { DockIntentReceiver, deliverDockIntent } from "@/components/coach/attachments/dock-handoff";
import type { BarcodeMatch, BarcodeResponse } from "@/lib/barcode/client";
import { signAndUpload } from "@/lib/capture-client";
vi.mock("@/lib/capture-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/capture-client")>()),
  signAndUpload: vi.fn(async () => ({ kind: "uploaded", path: "u/1/photo.jpg" })),
}));
vi.mock("@/lib/media/resize", () => ({ resizeImage: vi.fn(async (f: Blob) => f) }));
afterEach(() => { cleanup(); vi.useRealTimers(); });
type Ambig = Extract<BarcodeResponse, { status: "ambiguous" }>;
const B = "4006381333931", G = "04006381333931", T1 = "2026-10-04T12:00:00.000Z";
const match = { foodRefId: "f1", catalogFoodId: 1, revisionId: 42, description: "Rice crackers" } as BarcodeMatch;
const resolved: BarcodeResponse = { status: "resolved", gtin14: G, cached: false, match };
const ambig: Ambig = { status: "ambiguous", gtin14: G, cached: false,
  matches: [match, { ...match, revisionId: 43, description: "Rice crackers, salted" }] };
const notFound: BarcodeResponse = { status: "not_found", gtin14: G, searchHint: {} };
const photo = new Blob(["jpeg"], { type: "image/jpeg" }), account = () => ({ userId: "u", epoch: 1 });
const read: () => Promise<string | null> = async () => B;
describe("barcodeInPhoto", () => {
  it("resolves product, asks on ambiguity, freezes clock, and reports gone", async () => {
    const resolve = vi.fn(async () => ({ kind: "resolved" as const, response: resolved }));
    const found = await barcodeInPhoto(photo, { read, resolve, account, now: () => new Date(T1) });
    expect(resolve).toHaveBeenCalledWith({ userId: "u", epoch: 1 }, B, undefined, undefined);
    expect(found).toMatchObject({ kind: "product", text: "Scanned Rice crackers",
      attachment: { kind: "barcode", v: 1, gtin14: G, foodRefId: "f1", revisionId: "42", scannedAt: T1 } });
    expect(await barcodeInPhoto(photo, { read, resolve: async () => ({ kind: "resolved", response: ambig }), account }))
      .toEqual({ kind: "choose", response: ambig, captured: expect.objectContaining({ at: expect.any(Date) }) });
    const times = [new Date("2026-10-04T23:59:00Z"), new Date("2026-10-05T00:03:00Z")];
    const now = vi.fn(() => times.shift() ?? new Date("2026-10-06T00:00:00Z"));
    expect(await barcodeInPhoto(photo, { read, account, now, resolve }))
      .toMatchObject({ attachment: { scannedAt: "2026-10-04T23:59:00.000Z" } });
    expect(now).toHaveBeenCalledTimes(1);
    expect(await barcodeInPhoto(photo, { read, resolve: async () => ({ kind: "gone" }), account })).toEqual({ kind: "gone" });
  });
  it.each<[string, NonNullable<Parameters<typeof barcodeInPhoto>[1]>]>([
    ["no code", { read: async () => null }], ["throws", { read, resolve: async () => { throw new Error("boom"); } }],
    ["not_found", { read, resolve: async () => ({ kind: "resolved" as const, response: notFound }) }],
    ["offline", { read, resolve: async () => ({ kind: "offline" as const }) }],
    ["unreadable", { read, resolve: async () => ({ kind: "unreadable" as const }) }], ["no account", { read, account: () => null }],
  ])("falls back to photo on %s", async (_l, deps) => expect(await barcodeInPhoto(photo, { account, ...deps })).toEqual({ kind: "photo" }));
});
describe("DockIntentReceiver", () => {
  async function deliver(readBarcode: Parameters<typeof DockIntentReceiver>[0]["readBarcode"], scanEnabled = true) {
    const onAttachment = vi.fn(async () => true);
    render(<DockIntentReceiver ready onAttachment={onAttachment} scanEnabled={scanEnabled} readBarcode={readBarcode} />);
    await act(async () => { deliverDockIntent({ kind: "photo", file: new File(["x"], "pack.jpg") }); });
    await act(async () => { await Promise.resolve(); }); return onAttachment;
  }
  it("handles product, photo fallback, ambiguity dialog, and scanEnabled=false", async () => {
    const att = { kind: "barcode" } as never;
    expect(await deliver(async () => ({ kind: "product", attachment: att, text: "Scanned Rice crackers" })))
      .toHaveBeenCalledWith(att, "Scanned Rice crackers"); cleanup();
    expect(await deliver(async () => ({ kind: "photo" }))).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "capture", method: "photo", mediaPath: "u/1/photo.jpg" }), "Sent a photo"); cleanup();
    const ch = await deliver(async (_f, d) => ({ kind: "choose", response: ambig, captured: d!.captured! }));
    expect([ch.mock.calls.length, Boolean(screen.getByRole("dialog", { name: "Which one?" }))]).toEqual([0, true]); cleanup();
    const reader = vi.fn(async () => ({ kind: "photo" as const }));
    expect(await deliver(reader, false)).toHaveBeenCalledWith(expect.objectContaining({ kind: "capture" }), "Sent a photo");
    expect(reader).not.toHaveBeenCalled();
  });
  it("preserves handoff instant across slow read, upload retry, and ambiguity pick", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(T1));
    vi.mocked(signAndUpload).mockResolvedValueOnce({ kind: "failed", outcome: { message: "Upload failed." } } as never);
    const retry = await deliver(async () => { vi.setSystemTime(new Date("2026-10-04T12:20:00Z")); return { kind: "photo" }; });
    await waitFor(() => screen.getByRole("button", { name: "Try again" })); expect(retry).not.toHaveBeenCalled();
    vi.setSystemTime(new Date("2026-10-05T09:00:00Z"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
    await waitFor(() => expect(retry).toHaveBeenCalledTimes(1));
    expect(retry).toHaveBeenCalledWith(expect.objectContaining({ pickedAt: T1 }), "Sent a photo"); cleanup();
    vi.setSystemTime(new Date(T1));
    const pick = await deliver(async (_f, d) => ({ kind: "choose", response: ambig, captured: d!.captured! }));
    vi.setSystemTime(new Date("2026-10-05T09:00:00Z"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Rice crackers, salted/ })); });
    await waitFor(() => expect(pick).toHaveBeenCalled());
    expect(pick).toHaveBeenCalledWith(expect.objectContaining({ kind: "barcode", scannedAt: T1 }), expect.anything(), expect.anything());
  });
});
