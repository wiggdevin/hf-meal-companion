// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import InstallPromptCapture, { OPEN_COUNT_CHANGED_EVENT } from "@/components/InstallPromptCapture";
import {
  __resetAndroidInstallCaptureForTests, ANDROID_INSTALLED_EVENT, attachAndroidInstallCapture,
  readDeferredInstallPrompt, type BeforeInstallPromptEvent,
} from "@/lib/install-prompt/android-capture";
import { __resetPageOpenTrackingForTests, OPEN_COUNT_KEY } from "@/lib/install-prompt/readiness";
import type { Store } from "@/lib/types";
import { setProp, tap } from "@/tests/helpers/coloc/components/_helpers-a";
import InstallPrompt, { DISMISSED_KEY, LEGACY_DISMISSED_KEY, dismissedIn } from "./InstallPrompt";

const source = readFileSync(path.join(__dirname, "InstallPrompt.tsx"), "utf-8");
const MEAL_STORE: Pick<Store, "days"> = { days: { "2026-10-08": { date: "2026-10-08", eaten: { "meal-1": "2026-10-08T12:00:00Z" } } } };
const TWO_MEALS: Pick<Store, "days"> = {
  days: { "2026-10-08": { date: "2026-10-08", eaten: { "meal-1": "2026-10-08T12:00:00Z", "meal-2": "2026-10-08T18:00:00Z" } } },
};
const EMPTY_STORE: Pick<Store, "days"> = { days: {} };

const ios = (tail: string, os = "iPhone; CPU iPhone OS 18_0") =>
  `Mozilla/5.0 (${os} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${tail} Mobile/15E148 Safari/604.1`;
const IPHONE_SAFARI = ios("Version/18.0");
const IPAD_SAFARI = ios("Version/18.0", "iPad; CPU OS 18_0");
const IPHONE_CHROME = ios("CriOS/128.0");
const IPHONE_CHROME_OLD = ios("CriOS/118.0", "iPhone; CPU iPhone OS 16_0");
const IPHONE_FIREFOX = ios("FxiOS/118.0");
const IPHONE_INSTAGRAM = `${IPHONE_SAFARI} Instagram 300.0.0.0.0`;
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36";
const DESKTOP_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

const asAgent = (ua: string, platform = "", maxTouchPoints = 0) => {
  setProp(window.navigator, "userAgent", ua);
  setProp(window.navigator, "platform", platform);
  setProp(window.navigator, "maxTouchPoints", maxTouchPoints);
};
const stubMedia = (matchStandalone = false) => {
  window.matchMedia = ((q: string) => ({
    matches: matchStandalone && q === "(display-mode: standalone)", media: q, addEventListener: () => {}, removeEventListener: () => {},
  })) as never;
};
const setVisibility = (state: DocumentVisibilityState) => {
  setProp(document, "visibilityState", state);
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
};
function firePrompt(mode: "accepted" | "dismissed" | "reject" = "accepted") {
  const preventDefault = vi.fn();
  const prompt = mode === "reject" ? vi.fn().mockRejectedValue(new Error("blocked")) : vi.fn().mockResolvedValue(undefined);
  const event = new Event("beforeinstallprompt") as unknown as BeforeInstallPromptEvent;
  Object.defineProperty(event, "preventDefault", { value: preventDefault });
  Object.defineProperty(event, "prompt", { value: prompt });
  Object.defineProperty(event, "userChoice", mode === "reject"
    ? { get: () => Promise.reject(new Error("unused")) } : { value: Promise.resolve({ outcome: mode, platform: "web" }) });
  window.dispatchEvent(event);
  return { preventDefault, prompt };
}
const capturePrompt = (mode: "accepted" | "dismissed" | "reject" = "accepted") => {
  attachAndroidInstallCapture(); return firePrompt(mode);
};

it("InstallPrompt source and dismiss key never claim reminders, stay clean, and read legacy key", () => {
  expect(source).not.toMatch(/install[^<]*for reminders/i);
  expect(source).not.toMatch(/that also turns? on (the )?meal reminders/i);
  expect(DISMISSED_KEY).toBe("meal-companion:install-prompt-dismissed");
  expect(source).toContain("setItem(DISMISSED_KEY"); expect(source).not.toContain("setItem(LEGACY_DISMISSED_KEY");
  expect(LEGACY_DISMISSED_KEY).not.toBe(DISMISSED_KEY); expect(LEGACY_DISMISSED_KEY).toMatch(/install-prompt-dismissed$/);
  const store = (entries: Record<string, string>) => ({ getItem: (k: string) => entries[k] ?? null });
  expect([dismissedIn(store({ [LEGACY_DISMISSED_KEY]: "1" })), dismissedIn(store({ [DISMISSED_KEY]: "1" })),
    dismissedIn(store({})), dismissedIn(store({ [DISMISSED_KEY]: "0" }))]).toEqual([true, true, false, false]);
  expect(source).not.toMatch(/\b(?:\x53\x61\x73\x68\x61|\x44\x65\x76\x69\x6e)\b/i);
});

describe("InstallPrompt and InstallPromptCapture", () => {
  const reset = () => {
    cleanup(); localStorage.clear(); sessionStorage.clear();
    __resetAndroidInstallCaptureForTests(); __resetPageOpenTrackingForTests();
    setProp(document, "visibilityState", "visible"); setProp(window.navigator, "standalone", undefined); stubMedia();
  };
  const installBtn = () => screen.findByRole("button", { name: "Install" });
  beforeEach(reset);
  afterEach(() => { reset(); vi.useRealTimers(); });

  it("hides when standalone or dismissed and gates on a logged meal or second open", () => {
    asAgent(IPHONE_SAFARI); stubMedia(true);
    expect(render(<InstallPrompt store={MEAL_STORE} />).container.textContent).toBe("");
    reset(); stubMedia(); setProp(window.navigator, "standalone", true);
    expect(render(<InstallPrompt store={MEAL_STORE} />).container.textContent).toBe("");
    reset(); asAgent(IPHONE_CHROME);
    const first = render(<InstallPrompt store={MEAL_STORE} />);
    fireEvent.click(screen.getByLabelText("Dismiss"));
    expect([first.container.textContent, localStorage.getItem(DISMISSED_KEY)]).toEqual(["", "1"]);
    cleanup(); expect(render(<InstallPrompt store={MEAL_STORE} />).container.textContent).toBe("");
    reset(); asAgent(IPHONE_SAFARI);
    const { rerender, container } = render(<InstallPrompt store={EMPTY_STORE} />);
    expect(container.textContent).toBe("");
    for (let i = 0; i < 5; i += 1) rerender(<InstallPrompt store={{ days: {} }} />);
    expect(localStorage.getItem(OPEN_COUNT_KEY)).toBeNull();
    localStorage.setItem(OPEN_COUNT_KEY, "1"); act(() => { window.dispatchEvent(new Event(OPEN_COUNT_CHANGED_EVENT)); });
    expect(screen.queryByText("Install JADOS")).toBeNull();
    localStorage.setItem(OPEN_COUNT_KEY, "2"); act(() => { window.dispatchEvent(new Event(OPEN_COUNT_CHANGED_EVENT)); });
    expect(screen.getByText("Install JADOS")).toBeTruthy();
    reset(); render(<InstallPrompt store={MEAL_STORE} />); expect(screen.getByText("Install JADOS")).toBeTruthy();
    reset(); localStorage.setItem(OPEN_COUNT_KEY, "2"); render(<InstallPrompt store={EMPTY_STORE} />);
    expect(screen.getByText("Install JADOS")).toBeTruthy();
  });

  it("handles Android install, appinstalled, desktop Safari, and unavailable rejection until fresh prompt", async () => {
    asAgent(DESKTOP_SAFARI); attachAndroidInstallCapture();
    expect(render(<InstallPrompt store={MEAL_STORE} />).container.textContent).toBe("");
    reset(); asAgent(ANDROID_CHROME); const { preventDefault } = capturePrompt("accepted");
    render(<InstallPrompt store={MEAL_STORE} />); expect(preventDefault).toHaveBeenCalledOnce();
    fireEvent.click(await installBtn());
    await waitFor(() => expect(screen.queryByText("Install JADOS")).toBeNull());
    expect(localStorage.getItem(DISMISSED_KEY)).toBe("1");
    reset(); capturePrompt("accepted");
    render(<InstallPrompt store={MEAL_STORE} />); await screen.findByText("Install JADOS");
    window.dispatchEvent(new Event(ANDROID_INSTALLED_EVENT));
    await waitFor(() => expect(screen.queryByText("Install JADOS")).toBeNull());
    reset(); capturePrompt("reject");
    const { rerender } = render(<InstallPrompt store={MEAL_STORE} />);
    fireEvent.click(await installBtn()); await screen.findByText(/isn.t available right now/i);
    expect([screen.queryByText(/Installing…/), screen.queryByRole("button", { name: "Install" }),
      localStorage.getItem(DISMISSED_KEY)]).toEqual([null, null, null]);
    expect(screen.getByText("Install JADOS")).toBeTruthy();
    rerender(<InstallPrompt store={{ ...MEAL_STORE, days: { ...MEAL_STORE.days } }} />);
    expect(screen.getByText(/isn.t available right now/i)).toBeTruthy();
    rerender(<InstallPrompt store={TWO_MEALS} />);
    expect(screen.getByText(/isn.t available right now/i)).toBeTruthy();
    firePrompt("accepted"); expect(await installBtn()).toBeTruthy();
    expect(screen.queryByText(/isn.t available right now/i)).toBeNull();
  });

  it.each<[string, number, Pick<Store, "days">, boolean]>([
    ["within cooldown", 3 * 24 * 60 * 60_000, MEAL_STORE, false],
    ["new meal inside cooldown", 60_000, TWO_MEALS, true],
    ["past 7-day cooldown", 8 * 24 * 60 * 60_000, MEAL_STORE, true],
  ])("declined prompt %s -> visible=%s", async (_n, deltaMs, nextStore, visible) => {
    asAgent(ANDROID_CHROME); capturePrompt("dismissed");
    const rendered = render(<InstallPrompt store={MEAL_STORE} />);
    fireEvent.click(await installBtn());
    await waitFor(() => expect(screen.queryByText("Install JADOS")).toBeNull());
    expect(localStorage.getItem(DISMISSED_KEY)).toBeNull();
    const declinedAt = Date.now(); rendered.unmount();
    vi.useFakeTimers(); vi.setSystemTime(declinedAt + deltaMs);
    capturePrompt("dismissed"); render(<InstallPrompt store={nextStore} />);
    expect(Boolean(screen.queryByText("Install JADOS"))).toBe(visible);
  });

  it("shows iOS Safari guide with status role on iPhone/iPad and dismisses cleanly", () => {
    asAgent(IPHONE_SAFARI); const first = render(<InstallPrompt store={MEAL_STORE} />);
    expect(screen.getByText(/bottom toolbar/)).toBeTruthy(); expect(screen.getAllByText(/Share/)[0]).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Add to Home Screen");
    tap("Got it"); expect([first.container.textContent, localStorage.getItem(DISMISSED_KEY)]).toEqual(["", "1"]);
    reset(); asAgent(IPAD_SAFARI, "MacIntel", 5);
    render(<InstallPrompt store={MEAL_STORE} />); expect(screen.getByText(/top-right toolbar/)).toBeTruthy();
  });

  it.each<[string, string, RegExp, boolean]>([
    ["Chrome iOS", IPHONE_CHROME, /Tap Share in your browser, then Add to Home Screen/, false],
    ["older Chrome iOS", IPHONE_CHROME_OLD, /Tap Share in your browser, then Add to Home Screen/, false],
    ["Firefox iOS", IPHONE_FIREFOX, /Tap Share in your browser, then Add to Home Screen/, false],
    ["Instagram webview", IPHONE_INSTAGRAM, /Open this page in Safari/, true],
  ])("%s browsers show appropriate guidance (open safari fallback=%s)", (_n, ua, shown, isSafariFallback) => {
    asAgent(ua); render(<InstallPrompt store={MEAL_STORE} />);
    expect(screen.getByText(shown)).toBeTruthy();
    if (!isSafariFallback) expect(screen.queryByText(/Open this page in Safari/)).toBeNull();
  });

  it("InstallPromptCapture renders nothing, captures prompt, records once per load, and tracks visibility", () => {
    const onChanged = vi.fn(); window.addEventListener(OPEN_COUNT_CHANGED_EVENT, onChanged);
    const { container, unmount } = render(<InstallPromptCapture />);
    expect([container.textContent, localStorage.getItem(OPEN_COUNT_KEY)]).toEqual(["", "1"]);
    expect(onChanged).toHaveBeenCalledOnce();
    firePrompt("accepted"); expect(readDeferredInstallPrompt()).not.toBeNull();
    unmount(); render(<InstallPromptCapture />); render(<InstallPromptCapture />);
    expect(localStorage.getItem(OPEN_COUNT_KEY)).toBe("1");
    window.removeEventListener(OPEN_COUNT_CHANGED_EVENT, onChanged);
  });

  it.each<[number, string, number]>([[5, "1", 0], [31, "2", 1], [45, "2", 1]])(
    "InstallPromptCapture after %d min hidden -> count=%s, events=%d", (mins, count, events) => {
      vi.useFakeTimers(); render(<InstallPromptCapture />);
      const onChanged = vi.fn(); window.addEventListener(OPEN_COUNT_CHANGED_EVENT, onChanged);
      setVisibility("hidden"); vi.advanceTimersByTime(mins * 60_000); setVisibility("visible");
      expect([localStorage.getItem(OPEN_COUNT_KEY), onChanged.mock.calls.length]).toEqual([count, events]);
      window.removeEventListener(OPEN_COUNT_CHANGED_EVENT, onChanged);
    });
});
