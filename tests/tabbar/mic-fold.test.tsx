// @vitest-environment jsdom
// The dock's microphone when the ask field folds away. The real TabBar, field and hold controller; only the browser's speech and recorder are stand-ins.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TabBar from "@/components/TabBar";
import type { SpeechHandlers } from "@/lib/coach/speech-api";

const mic = vi.hoisted(() => ({ path: "/", speech: true, on: false, heard: null as unknown, wrote: (_: string) => {}, aborted: false }));
vi.mock("@/lib/coach/speech-api", async (original) => ({ ...await original<object>(), micAvailable: () => true }));
vi.mock("@/lib/voice/dictation-io", () => ({ dictationIo: () => ({
  listen: (handlers: unknown) => {
    if (!mic.speech) return null;
    mic.on = true; mic.heard = handlers; const off = () => { mic.on = false; }; return { stop: off, abort: off };
  },
  record: async ({ onClip }: { onClip: (clip: Blob) => void }) => {
    mic.on = true; const off = () => { mic.on = false; };
    return { stop: () => { off(); onClip(new Blob(["voice"])); }, cancel: off };
  },
  transcribe: (_clip: Blob, signal: AbortSignal) => new Promise((done) => {
    signal.addEventListener("abort", () => { mic.aborted = true; }); mic.wrote = (text) => done({ ok: true, text });
  }) }) }));
vi.mock("next/navigation", () => ({ usePathname: () => mic.path, useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/components/CapabilitiesProvider", () => ({
  useCapabilities: () => ({ coach: true, scan: false, captureMethods: ["photo"] }),
}));
afterEach(() => { cleanup(); Object.assign(mic, { path: "/", speech: true, on: false, heard: null, aborted: false }); });

const box = () => document.querySelector<HTMLTextAreaElement>('textarea[role="searchbox"]')!;
const app = () => <><button type="button">Page button</button><TabBar /></>;
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const hear = (text: string) => act(() => { (mic.heard as SpeechHandlers).onSegment({ text, final: true }); });
const record = () => {
  const view = render(app()); tap(/^Ask/); tap("Record message");
  expect(screen.getByRole("button", { name: "Stop recording" })).toBeTruthy(); return view;
};

describe("the dock microphone when the ask field folds away", () => {
  it.each([
    ["Show all tabs", () => tap("Show all tabs")],
    ["another page", (view: ReturnType<typeof record>) => { mic.path = "/shop"; view.rerender(app()); }],
    ["focus leaving the empty field", () => {
      act(() => { screen.getByRole("button", { name: "Stop recording" }).focus(); });
      act(() => { screen.getByRole("button", { name: "Page button" }).focus(); });
    }],
  ] as const)("stops on %s, and writes down nothing said afterwards", (_name, fold) => {
    const view = record(); expect(mic.on).toBe(true);
    fold(view); expect(box().closest("form")!.hasAttribute("inert")).toBe(true);
    hear("private talk in the room"); expect({ on: mic.on, box: box().value }).toEqual({ on: false, box: "" });
  });

  it("keeps the words it had already heard, ready to review", () => {
    record(); hear("two eggs"); tap("Show all tabs"); expect(mic.on).toBe(false);
    tap(/^Ask/); expect(box().value).toBe("two eggs"); expect(screen.getByRole("button", { name: "Review recording" })).toBeTruthy();
  });

  it("stops a recorded clip and writes down what was said before the fold", async () => {
    mic.speech = false; record(); await act(async () => {}); expect(mic.on).toBe(true);
    tap("Show all tabs"); await act(async () => {}); expect(mic.on).toBe(false);
    await act(async () => { mic.wrote("two eggs and rice"); });
    await waitFor(() => expect(box().value).toBe("two eggs and rice")); expect(mic.aborted).toBe(false);
  });

  it("still writes down a clip that the person had already stopped", async () => {
    mic.speech = false; record(); await act(async () => {});
    tap("Stop recording"); await act(async () => {}); tap("Show all tabs");
    await act(async () => { mic.wrote("two eggs and rice"); });
    await waitFor(() => expect(box().value).toBe("two eggs and rice")); expect(mic.aborted).toBe(false);
  });
});
