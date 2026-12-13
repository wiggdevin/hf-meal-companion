// @vitest-environment jsdom
/**
 * JG-003: a question or a scan asked on one account's screen never goes out as the next account.
 * Real client (lib/coach-client.ts); only the network is stubbed.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CoachShell from "@/components/coach/CoachShell";
import type { CoachAttachment } from "@/lib/coach/attachments";
import { bindAccount, unbindAccount } from "@/lib/device/account";

const scan = { kind: "barcode", v: 1, gtin14: "00012345678905", foodRefId: "11111111-1111-4111-8111-111111111111",
  revisionId: "1", localDate: "2026-09-19", scannedAt: "2026-09-19T16:00:00.000Z" } as CoachAttachment;
const fetchMock = vi.fn((_url: string) => new Promise<Response>(() => {}));
const turns = () => fetchMock.mock.calls.filter(([url]) => /coach/.test(String(url)));

beforeEach(() => {
  localStorage.clear(); fetchMock.mockClear(); vi.stubGlobal("fetch", fetchMock);
  unbindAccount(); bindAccount("user-a");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** Longer than any read a turn may wait for before it posts. */
const settled = () => new Promise((done) => setTimeout(done, 1_100));

it.each(["Ask", "Scan"])("%s: nothing is sent once the account changed", async (name) => {
  render(<CoachShell userId="user-a" threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()}
    toolbar={(controls) => <>
      <button type="button" onClick={() => controls.sendText("plan salmon")}>Ask</button>
      <button type="button" onClick={() => controls.sendAttachment(scan, "Scanned crackers")}>Scan</button>
    </>} />);
  fireEvent.click(screen.getByRole("button", { name }));
  await vi.waitFor(() => expect(turns()).toHaveLength(1), { timeout: 3_000 });
  cleanup(); fetchMock.mockClear();

  render(<CoachShell userId="user-a" threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()}
    toolbar={(controls) => <>
      <button type="button" onClick={() => controls.sendText("plan salmon")}>Ask</button>
      <button type="button" onClick={() => controls.sendAttachment(scan, "Scanned crackers")}>Scan</button>
    </>} />);
  unbindAccount(); bindAccount("user-b");
  fireEvent.click(screen.getByRole("button", { name }));
  await settled();
  expect(turns()).toHaveLength(0);
});
