// @vitest-environment jsdom
// The microphone when Dash closes. The real dock, screen, box and hold controller; only the browser's speech and recorder are stand-ins.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TabBar from "@/components/TabBar";
import { openCoach } from "@/components/dock/open-coach";
import { attachedSource, clearUnsent } from "@/components/dock/unsent";
import { askSource } from "@/lib/coach/source";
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
vi.mock("next/navigation", () => ({ usePathname: () => mic.path }));
vi.mock("@/components/CapabilitiesProvider", () => ({
  useCapabilities: () => ({ coach: true, scan: false, captureMethods: ["photo"] }),
}));
vi.mock("@/components/coach/CoachConversation", () => ({ default: () => null }));
afterEach(() => { cleanup(); clearUnsent(); Object.assign(mic, { path: "/", speech: true, on: false, heard: null, aborted: false }); });

const box = () => document.querySelector<HTMLTextAreaElement>('textarea[role="searchbox"]');
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const hear = (text: string) => act(() => { (mic.heard as SpeechHandlers).onSegment({ text, final: true }); });
const close = () => { fireEvent.keyDown(document.body, { key: "Escape" }); };
const off = () => waitFor(() => expect(mic.on).toBe(false));
const gone = () => waitFor(() => expect(box()).toBeNull());
const record = () => {
  const view = render(<TabBar />); tap(/^Ask/); tap("Record message");
  expect(screen.getByRole("button", { name: "Stop recording" })).toBeTruthy(); return view;
};

describe("the microphone when Dash closes", () => {
  it.each([
    ["the close", close], ["another page", (view: ReturnType<typeof record>) => { mic.path = "/shop"; view.rerender(<TabBar />); }],
  ] as const)("stops on %s, and writes down nothing said afterwards", async (_name, leave) => {
    const view = record(); expect(mic.on).toBe(true); leave(view); await off();
    hear("private talk in the room"); await gone(); tap(/^Ask/); expect([mic.on, box()!.value]).toEqual([false, ""]);
  });

  it("keeps the words it had already heard", async () => {
    record(); hear("two eggs"); close(); await off(); await gone(); tap(/^Ask/); expect(box()!.value).toBe("two eggs");
  });

  it.each([
    ["stops a recorded clip and writes down what was said before", async () => {}],
    ["still writes down a clip that the person had already stopped", async () => { tap("Stop recording"); await act(async () => {}); }],
  ])("%s", async (_name, first) => {
    mic.speech = false; record(); await act(async () => {}); expect(mic.on).toBe(true);
    await first(); close(); await off();
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    await act(async () => { mic.wrote("two eggs and rice"); }); await gone(); expect(mic.aborted).toBe(false);
    tap(/^Ask/); expect(box()!.value).toBe("two eggs and rice");
  });

  it("keeps what a recorded question is about until its words are there", async () => {
    const bowl = askSource("Rice bowl", "Rice · 180 g", "basket"), about = () => attachedSource()?.title;
    mic.speech = false; render(<TabBar />); act(() => { openCoach({ source: bowl }); }); tap("Record message"); await act(async () => {});
    close(); await off(); await act(async () => { await new Promise((r) => setTimeout(r, 700)); }); expect(about()).toBe("Rice bowl");
    await act(async () => { mic.wrote("is it enough"); }); await gone(); tap(/^Ask/); expect([box()!.value, about()]).toEqual(["is it enough", "Rice bowl"]);
    fireEvent.change(box()!, { target: { value: "" } }); close(); await waitFor(() => expect(about()).toBeUndefined());
  });
});
