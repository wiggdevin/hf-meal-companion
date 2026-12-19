// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import CoachScreen from "@/app/coach/CoachScreen";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import CoachChat from "@/components/CoachChat";
import { click, draftBlock, noRole } from "@/tests/coach/_w4c1_b3_helpers";
import { jsonRes } from "@/tests/coach/_w4c1_helpers";
import { barcodeResponse } from "@/tests/coach/editors/fixtures";
import { resetTestAccount } from "@/tests/helpers/account";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
vi.mock("@/components/BarcodeScanSheet", () => ({
  default: ({ onClose }: { onClose: () => void }) => (
    <div role="dialog" aria-label="Scan"><button type="button" onClick={onClose}>Close scan</button></div>
  ),
}));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });
const renderChat = (scan: boolean) => render(
  <CapabilitiesProvider value={{ coach: true, scan, captureMethods: [] }}>
    <CoachChat userId="user-1" threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()} />
  </CapabilitiesProvider>,
);

it("consumes ?open=scan once when enabled, shows notice when off, and keeps header inside shell", async () => {
  window.history.replaceState(null, "", "/coach?open=scan&kept=1");
  renderChat(true);
  expect(await screen.findByRole("dialog", { name: "Scan" })).toBeTruthy();
  expect(window.location.pathname + window.location.search).toBe("/coach?kept=1");
  click("Close scan"); await waitFor(() => noRole("dialog", "Scan")); cleanup();
  window.history.replaceState(null, "", "/coach?open=scan");
  renderChat(false);
  expect(await screen.findByText("Scanning isn't available yet")).toBeTruthy();
  noRole("dialog", "Scan"); expect(window.location.pathname + window.location.search).toBe("/coach"); cleanup();
  render(<CapabilitiesProvider value={{ coach: false, scan: false, captureMethods: [] }}><CoachScreen /></CapabilitiesProvider>);
  expect(screen.getByRole("heading", { name: "JADOS" }).closest('[data-testid="coach-shell"]')).toBeTruthy();
});

it("uses production commit and delete clients for a live log draft without handler injection", async () => {
  await resetTestAccount(); globalThis.indexedDB = new IDBFactory(); localStorage.clear();
  const block = draftBlock("live-barcode-block", barcodeResponse as never, { source: "barcode", slot: "meal-2" });
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/coach") return jsonRes({ threadId: "4f1b1a2c-0000-4000-8000-000000000001", suggestions: [],
      actions: [], draft: null, deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "test" },
      timings: { model: 1, ground: 1 }, messages: [{ id: "assistant-1", role: "assistant", content: "Check it",
        seq: 2, createdAt: "2026-09-19T16:00:01.000Z", blocks: [block] }] });
    return url === "/api/log/commit" ? jsonRes({ error: "offline" }, 503) : new Response(null, { status: 202 });
  });
  vi.stubGlobal("fetch", fetchMock);
  renderChat(false);
  act(() => window.dispatchEvent(new CustomEvent("coach:dock-submit", { detail: { text: "Log these crackers" } })));
  click((await screen.findByRole("button", { name: "Log it" })).textContent!);
  await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u) === "/api/log/commit")).toBe(true));
  expect(await screen.findByText("Logged")).toBeTruthy();
  click("Undo"); expect(await screen.findByText("Dismissed")).toBeTruthy();
});
