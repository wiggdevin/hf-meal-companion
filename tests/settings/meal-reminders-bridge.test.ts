// @vitest-environment jsdom
/** JA-008: the page and the iPhone app agree on the reminder messages. Runs the script the app injects. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

const shell = readFileSync(
  path.resolve(__dirname, "../../apple/MealCompanion/Apps/iOS/JADASWebShellView.swift"), "utf8");
const script = /bridgeScript = """\n([\s\S]*?)\n {4}"""/.exec(shell)![1];
const ACTIONS = ["getMealReminders", "setMealReminders", "clearMealReminders"] as const;

afterEach(() => { delete window.jadasNative; Reflect.deleteProperty(window, "webkit"); });

it("the app's script posts each reminder message as the app reads it", () => {
  const postMessage = vi.fn();
  Object.assign(window, { webkit: { messageHandlers: { jadasNative: { postMessage } } } });
  new Function(script)();
  const message = { request: "r", account: "a", ask: true, meals: [{ number: 1, time: "08:00" }] };
  for (const action of ACTIONS) {
    window.jadasNative![action]!(message);
    expect(postMessage).toHaveBeenLastCalledWith({ ...message, action });
    expect(shell).toMatch(new RegExp(`case [^\\n]*"${action}"`));
  }
});

it("reminder messages are handled only after the main-frame and origin check", () => {
  const guard = shell.indexOf("message.frameInfo.isMainFrame");
  expect(guard).toBeGreaterThan(0);
  expect(shell.indexOf('case "getMealReminders"')).toBeGreaterThan(guard);
});
