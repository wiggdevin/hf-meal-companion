// @vitest-environment jsdom
import { createElement, useLayoutEffect } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { clearCoachDockText, COACH_DOCK_SUBMIT_EVENT, deliverDockText, queueCoachDockText, useCoachDockSubmit }
  from "@/components/coach/use-dock-submit";

type Detail = { text: string; accepted: boolean; received?: boolean };
function Probe({ send, onCommit }: { send: (text: string) => boolean; onCommit?: () => void }) {
  useCoachDockSubmit(send, false); useLayoutEffect(() => { onCommit?.(); }); return null;
}
let root: Root | null = null; let container: HTMLDivElement | null = null;
afterEach(() => { clearCoachDockText(); flushSync(() => root?.unmount()); container?.remove(); root = null; container = null; });
const dispatch = (text: string): Detail => {
  const detail: Detail = { text, accepted: true };
  window.dispatchEvent(new CustomEvent(COACH_DOCK_SUBMIT_EVENT, { detail }));
  return detail;
};

it("calls the last committed send before passive effects flush", () => {
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT; env.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    const restoring = vi.fn(() => false); const ready = vi.fn(() => true);
    flushSync(() => root!.render(createElement(Probe, { send: restoring })));
    flushSync(() => undefined); dispatch("warm up"); restoring.mockClear();
    let detail: Detail | null = null;
    flushSync(() => root!.render(createElement(Probe, { send: ready, onCommit: () => { detail ??= dispatch("Hello"); } })));
    expect([restoring.mock.calls.length, ready.mock.calls, detail])
      .toEqual([0, [["Hello"]], expect.objectContaining({ received: true, accepted: true })]);
  } finally { env.IS_REACT_ACT_ENVIRONMENT = prev; }
});

it("parks one non-blank question until cleared", () => {
  expect([deliverDockText("first"), deliverDockText("second")]).toEqual([true, false]); clearCoachDockText();
  expect([queueCoachDockText("first"), queueCoachDockText("second")]).toEqual([true, false]); clearCoachDockText();
  expect([queueCoachDockText("   "), queueCoachDockText("real")]).toEqual([false, true]);
});
