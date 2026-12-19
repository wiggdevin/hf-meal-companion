// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultSettings } from "@/lib/store";
import { MIC_OFF_COPY, MIC_UNAVAILABLE_COPY } from "@/components/DictateMic";
import { onboardingDictationCopy, VOICE_RESTING_COPY } from "./dock/useDockDictation";
import { btn, fTid, findTap, qBtn, qTid, tap, tid } from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/lib/today/companion-ui", () => ({ COMPANION_UI_ENABLED: true }));
vi.mock("@/lib/profile/onboarding-client", () => ({
  loadOnboardingSettings: async () => defaultSettings(), persistSkippedOnboarding: async () => defaultSettings(),
  persistCompletedOnboarding: async () => ({ settings: defaultSettings(), constraintsSaved: true }),
  mirroredOnboardedAt: async () => "2026-10-08T00:00:00.000Z", retryOnboardingConstraints: async () => true,
  ONBOARDING_SYNC_WARNING: "sync warning", CONSTRAINT_SAVE_WARNING: "constraint warning",
}));
vi.mock("@/lib/sync/client", () => ({ flushOutboxNow: async () => true }));
const account = vi.hoisted(() => ({
  accountFetch: vi.fn(async (..._a: unknown[]): Promise<Response> => { throw new Error("offline in tests"); }),
  accountJson: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({})),
}));
vi.mock("@/lib/device/account", () => ({
  accountHandle: vi.fn(() => ({ userId: "u1" })), currentAccountOrNull: vi.fn(() => ({ userId: "u1", epoch: 1 })),
  onAccountReady: (fn: (h: { userId: string; epoch: number }) => void) => { fn({ userId: "u1", epoch: 1 }); return () => {}; },
  onAccountGone: () => () => {},
  accountFetch: (...a: unknown[]) => account.accountFetch(...a), accountJson: (...a: unknown[]) => account.accountJson(...a),
  rethrowAccountChanged: vi.fn(),
}));
vi.mock("@/components/Onboarding/useOnboardingFoodAccess", () => ({
  useOnboardingFoodAccess: () => ({ status: "unavailable", retry: vi.fn(), revalidate: vi.fn(async () => "unavailable") }),
}));
vi.mock("@/components/Onboarding/useStarterStep", () => ({
  useStarterStep: () => ({ choices: null, marks: {}, error: null, mark: vi.fn(), retry: vi.fn(), reread: vi.fn(async () => null) }),
}));
vi.mock("@/lib/onboarding/save-plan", () => ({ saveOnboardingPlan: vi.fn(async () => ({ ok: true })), RATE_NOT_ELIGIBLE_ERROR: "held" }));
const transcribeClip = vi.hoisted(() => vi.fn(async (_clip: Blob) => ({ ok: true as const, text: "lose fat 34", ms: 900 })));
vi.mock("@/lib/coach-transcribe-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/coach-transcribe-client")>()), transcribeClip: (clip: Blob) => transcribeClip(clip),
}));
import ConversationalOnboarding from "./ConversationalOnboarding";
import { loadOnboardingDraft } from "./v2/draft-store";

type Handler = ((event?: unknown) => void) | null;
class FakeRecognition {
  static made: FakeRecognition[] = [];
  lang = ""; interimResults = false; continuous = false; maxAlternatives = 1;
  onresult: Handler = null; onerror: Handler = null; onend: Handler = null; onstart: Handler = null; onaudiostart: Handler = null;
  start = vi.fn(); stop = vi.fn(); abort = vi.fn();
  constructor() { FakeRecognition.made.push(this); }
  say(text: string, isFinal = true) { this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] }); }
}
class FakeMediaRecorder {
  static made: FakeMediaRecorder[] = [];
  static isTypeSupported = (type: string) => type.startsWith("audio/mp4");
  state = "inactive"; ondataavailable: ((e: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null;
  constructor(_stream: unknown, readonly options: { mimeType: string }) { FakeMediaRecorder.made.push(this); }
  start() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["audio"], { type: this.options.mimeType }) });
    this.onstop?.();
  }
}
const extractCalls = () => account.accountFetch.mock.calls.filter((c) => c[1] === "/api/onboarding/extract");
const box = () => screen.getByRole("textbox", { name: "Tell JADOS" }) as HTMLTextAreaElement;
const mic = () => btn("Say it");
const pose = () => document.querySelector("[data-pose]")?.getAttribute("data-pose");
const line = () => qTid("composer-line")?.textContent ?? null;
const resetIdb = () => { (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory(); };
const withSR = () => { vi.stubGlobal("SpeechRecognition", FakeRecognition); render(<ConversationalOnboarding />); };
const nextCase = () => { cleanup(); resetIdb(); FakeRecognition.made = []; FakeMediaRecorder.made = []; vi.clearAllMocks(); };
function dictate(words: string): void {
  fireEvent.click(mic()); const rec = FakeRecognition.made.at(-1)!;
  act(() => { rec.onstart?.(); rec.say(words); }); tap("Stop dictation"); act(() => { rec.onend?.(); });
}
beforeEach(() => { resetIdb(); FakeRecognition.made = []; FakeMediaRecorder.made = []; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("onboarding voice", () => {
  it("keeps copy off food search, runs dictation flow, and aborts on mid-sentence goal tap", async () => {
    expect(onboardingDictationCopy("Capture is resting, try search")).toBe(VOICE_RESTING_COPY);
    expect(onboardingDictationCopy("Capture did not answer. Try search.")).toBe(VOICE_RESTING_COPY);
    expect(onboardingDictationCopy("Transcribing did not work. Type it, or try again."))
      .toBe("Transcribing did not work. Type it, or try again.");
    expect(onboardingDictationCopy(null)).toBeNull();
    withSR(); expect([mic().getAttribute("aria-pressed"), pose()]).toEqual(["false", "wave"]);
    fireEvent.click(mic()); const rec = FakeRecognition.made[0]; expect(rec.start).toHaveBeenCalledTimes(1);
    act(() => { rec.onstart?.(); rec.say("lose fat and I'm", false); });
    expect([box().value, box().readOnly, qBtn("Send"), pose(), line()])
      .toEqual(["lose fat and I'm", true, null, "listening", "Listening. Tap the mic when you are done."]);
    const stop = btn("Stop dictation");
    expect([stop.getAttribute("aria-pressed"), /size-11/.test(stop.className)]).toEqual(["true", true]);
    act(() => { rec.say("lose fat and I'm 34 years old"); });
    fireEvent.click(stop); expect(rec.stop).toHaveBeenCalledTimes(1); act(() => { rec.onend?.(); });
    expect([box().value, box().readOnly, extractCalls()]).toEqual(["lose fat and I'm 34 years old", false, []]);
    tap("Send"); await screen.findByRole("button", { name: "Prefer not to say" });
    expect(tid("facts-recap").textContent).toMatch(/34/); expect(mic()).toBeTruthy();
    nextCase(); withSR(); fireEvent.click(mic()); const r2 = FakeRecognition.made[0];
    act(() => { r2.onstart?.(); r2.say("I want to", false); }); tap("Lose weight");
    await screen.findByText("How old are you?"); expect([r2.abort.mock.calls.length > 0, box().readOnly]).toEqual([true, false]);
    act(() => { r2.say("I want to and I'm 34"); });
    expect([box().value, mic().getAttribute("aria-pressed"), extractCalls()]).toEqual(["I want to", "false", []]);
  }, 15_000);

  it("gates spoken health details, keeps unknown medicine local, and shares extract budget", async () => {
    withSR(); dictate("I have a peanut allergy"); expect(qTid("safety-round")).toBeNull();
    tap("Send"); await fTid("safety-round"); screen.getByText(/health or allergy detail/); expect(extractCalls()).toEqual([]);
    nextCase(); account.accountFetch.mockImplementation(async () => new Response("{}", { status: 200 }));
    withSR(); dictate("I'm on zorbatrex, want to lose weight"); tap("Send");
    await screen.findByText("How old are you?"); expect(extractCalls()).toEqual([]);
    nextCase(); account.accountJson.mockImplementation(async () => ({ status: "failed" }));
    withSR(); dictate("I want to get stronger"); tap("Send");
    await vi.waitFor(() => expect(extractCalls()).toHaveLength(1)); await screen.findByText(/didn’t catch that/);
    fireEvent.change(box(), { target: { value: "" } }); dictate("I just want to get in shape"); tap("Send");
    await vi.waitFor(() => expect(extractCalls()).toHaveLength(2));
    const sent = extractCalls().map((c) => JSON.parse(String((c[2] as RequestInit).body)) as {
      text: string; callsUsedThisSession: number;
    });
    expect([sent.map((b) => b.callsUsedThisSession), sent[1].text]).toEqual([[0, 1], "I just want to get in shape"]);
  });

  it("handles denied/missing mic, PWA audio/mp4 recording, and voice-only facts dock (B8)", async () => {
    withSR(); fireEvent.change(box(), { target: { value: "lose fat" } }); fireEvent.click(mic());
    act(() => { FakeRecognition.made[0].onerror?.({ error: "not-allowed" }); });
    expect([line(), box().value, box().readOnly]).toEqual([MIC_OFF_COPY, "lose fat", false]);
    tap("Send"); await screen.findByText("How old are you?");
    nextCase(); vi.unstubAllGlobals(); render(<ConversationalOnboarding />);
    expect([qBtn("Say it"), line()]).toEqual([null, MIC_UNAVAILABLE_COPY]);
    fireEvent.change(box(), { target: { value: "build muscle" } }); tap("Send"); await screen.findByText("How old are you?");
    nextCase(); vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(display-mode: standalone)" }));
    const fakeStream = { getTracks: () => [{ stop: vi.fn() }] };
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn(async () => fakeStream) } });
    try {
      withSR(); fireEvent.click(mic());
      await vi.waitFor(() => expect(FakeMediaRecorder.made).toHaveLength(1));
      expect(FakeRecognition.made).toHaveLength(0);
      expect(FakeMediaRecorder.made[0].options.mimeType).toMatch(/^audio\/mp4/);
      await vi.waitFor(() => expect(pose()).toBe("listening")); expect(box().readOnly).toBe(true);
      tap("Stop dictation"); await vi.waitFor(() => expect(transcribeClip).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(box().value).toBe("lose fat 34"));
      expect([box().readOnly, extractCalls()]).toEqual([false, []]); btn("Send");
    } finally { Reflect.deleteProperty(navigator, "mediaDevices"); }
    nextCase(); vi.unstubAllGlobals(); withSR(); tap("Lose weight"); await screen.findByText("How old are you?");
    expect([document.activeElement, screen.queryByRole("textbox", { name: "Tell JADOS" })])
      .toEqual([screen.getByLabelText("Age"), null]);
    expect(document.querySelector('[data-voice-only="true"]')).not.toBeNull(); expect(mic()).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Age"), { target: { value: "34" } }); tap("Next");
    await findTap("Female"); await screen.findByLabelText("Height");
    dictate("5 10"); tap("Send"); await screen.findByLabelText("Weight");
    expect(tid("facts-recap").textContent).toMatch(/5\u203210\u2033/);
    nextCase(); withSR(); tap("Lose weight"); await screen.findByText("How old are you?");
    dictate("I weigh 170"); tap("Send");
    await vi.waitFor(async () => {
      const d = await loadOnboardingDraft();
      expect([d?.settings.goal, d?.settings.weightKg]).toEqual(["lose_fat", undefined]);
    });
  });
});
