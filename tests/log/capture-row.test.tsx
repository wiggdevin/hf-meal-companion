/** T2 (B-03): CaptureRow renders enabled capture actions (and nothing when unset) inside LogFoodSheet. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import CaptureRow, { closeThenCapture } from "@/components/CaptureRow";
import LogFoodSheet from "@/components/LogFoodSheet";
import { CAPTURE_LABELS, SHORT_CAPTURE_LABELS, captureActions } from "@/lib/capture-client";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
const NOOP = () => {};
const KEYS = ["CAPTURE_METHODS", "NEXT_PUBLIC_CAPTURE_METHODS", "NEXT_PUBLIC_FEATURE_SCAN"] as const;
let saved: Partial<Record<(typeof KEYS)[number], string>> = {};
const forMethods = (m: readonly ("text" | "voice" | "label" | "photo")[]) =>
  (vi.stubEnv("NEXT_PUBLIC_CAPTURE_METHODS", m.join(",")), captureActions());
const sheet = () => renderToStaticMarkup(
  <LogFoodSheet mode="food" mine={{}} slot="meal-1" onAdd={NOOP} onSomethingElse={NOOP} onClose={NOOP} onCapture={NOOP} />);
const assertTwo = (m: string) => {
  expect(Object.values(CAPTURE_LABELS).filter((l) => m.includes(`aria-label="${l}"`)))
    .toEqual([CAPTURE_LABELS.text, CAPTURE_LABELS.photo]);
  for (const s of [`>${SHORT_CAPTURE_LABELS.text}<`, `>${SHORT_CAPTURE_LABELS.photo}<`]) expect(m).toContain(s);
  for (const s of [`>${SHORT_CAPTURE_LABELS.voice}<`, `>${SHORT_CAPTURE_LABELS.label}<`, "aria-disabled", "opacity-50"]) {
    expect(m).not.toContain(s);
  }
};

beforeEach(() => {
  saved = {};
  for (const k of KEYS) { if (process.env[k] !== undefined) saved[k] = process.env[k]; delete process.env[k]; }
});
afterEach(() => {
  vi.unstubAllEnvs();
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

describe("CaptureRow & LogFoodSheet capture actions", () => {
  it("renders empty/Scan/explicit-flag/live states, orders close-then-open, and integrates in LogFoodSheet", () => {
    const empty = renderToStaticMarkup(<CaptureRow actions={captureActions()} onCapture={NOOP} />);
    const scan = renderToStaticMarkup(<CaptureRow actions={captureActions()} onCapture={NOOP} scan={NOOP} />);
    const unset = sheet();
    vi.stubEnv("CAPTURE_METHODS", "text");
    expect([empty, scan.match(/<button/g)?.length ?? 0, scan.includes("Scan"),
      captureActions({}), captureActions({ NEXT_PUBLIC_CAPTURE_METHODS: "" })]).toEqual(["", 1, true, [], []]);
    vi.unstubAllEnvs();
    for (const s of [...Object.values(CAPTURE_LABELS), "aria-disabled", "opacity-50",
      ">Type<", ">Say or type<", ">Speak<", ">Scan<", ">Photo<"]) expect(unset).not.toContain(s);
    const live = renderToStaticMarkup(<CaptureRow actions={forMethods(["text", "photo"])} onCapture={NOOP} />);
    assertTwo(live);
    expect([live.includes("tabindex"), (live.match(/min-h-11/g) ?? []).length]).toEqual([false, 2]);
    expect([live.includes(`aria-label="${CAPTURE_LABELS.text}"`),
      live.includes(`aria-label="${CAPTURE_LABELS.photo}"`)]).toEqual([true, true]);
    const enabled = sheet();
    assertTwo(enabled);
    expect(enabled).toContain('placeholder="e.g. chicken, banana, chkn brst"');
    const order: string[] = [];
    closeThenCapture(() => order.push("close"), (m) => order.push(`open:${m}`))("text");
    expect(order).toEqual(["close", "open:text"]);
  });
});
