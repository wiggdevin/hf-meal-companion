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

vi.mock("next/navigation", () => ({ usePathname: () => "/coach", useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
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
  expect(screen.getByRole("heading", { name: "Dash" }).closest('[data-testid="dash-frame"]')).toBeTruthy();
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

it("ticks an answer on a card only when it is sent, and opens the builder only for a message that went out", async () => {
  await resetTestAccount(); globalThis.indexedDB = new IDBFactory(); localStorage.clear();
  const block = { kind: "ui", v: 1, id: "ui-1", root: { type: "card", children: [
    { type: "question", ask: "What next?", pick: "one", options: ["Eggs", "Build a training program"] }] } };
  let turns = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input) !== "/api/coach" ? new Response(null, { status: 202 })
    : jsonRes({ threadId: "4f1b1a2c-0000-4000-8000-000000000001", suggestions: [], actions: [], draft: null, deflected: false, toolsUsed: [],
      model: { provider: "gemini", modelId: "test" }, timings: { model: 1, ground: 1 }, messages: [{ id: `assistant-${++turns}`,
        role: "assistant", content: "Pick one", seq: turns * 2, createdAt: "2026-09-19T16:00:01.000Z", blocks: turns === 1 ? [block] : [] }] })));
  const onOpenProgramBuilder = vi.fn();
  render(<CapabilitiesProvider value={{ coach: true, scan: false, captureMethods: [] }}>
    <CoachChat userId="user-1" threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()} onOpenProgramBuilder={onOpenProgramBuilder} />
  </CapabilitiesProvider>);
  act(() => window.dispatchEvent(new CustomEvent("coach:dock-submit", { detail: { text: "What next" } })));
  const builder = await screen.findByRole("button", { name: "Build a training program" });
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  act(() => void window.dispatchEvent(new Event("offline")));
  click("Build a training program");
  expect([turns, builder.getAttribute("aria-pressed"), onOpenProgramBuilder.mock.calls.length]).toEqual([1, "false", 0]);
  online.mockReturnValue(true); act(() => void window.dispatchEvent(new Event("online")));
  click("Build a training program");
  await waitFor(() => expect([turns, onOpenProgramBuilder.mock.calls.length]).toEqual([2, 1]));
});
