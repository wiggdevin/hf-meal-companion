import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { enabledMethods, isMethodEnabled } from "./flags";
import { publicCaptureMethods, publicFeatureScan } from "./public-flags";

afterEach(() => vi.unstubAllEnvs());
describe("capture flags", () => {
  it.each([
    ["returns [] for empty value", "", []],
    ["trims, lowercases, keeps order", "text, Photo", ["text", "photo"]],
    ["drops unknown values", "text,barcode,voice", ["text", "voice"]],
    ["dedupes repeated values", "text,text,voice", ["text", "voice"]],
  ])("enabledMethods: %s", (_n, raw, want) => expect(enabledMethods(raw)).toEqual(want));
  it("enabledMethods falls back to public twin without raw value", () => {
    vi.stubEnv("NEXT_PUBLIC_CAPTURE_METHODS", "label,voice");
    expect(enabledMethods()).toEqual(["voice", "label"]);
  });
  it("enabledMethods prefers CAPTURE_METHODS over public twin", () => {
    vi.stubEnv("CAPTURE_METHODS", "text");
    vi.stubEnv("NEXT_PUBLIC_CAPTURE_METHODS", "photo");
    expect(enabledMethods()).toEqual(["text"]);
  });
  it("enabledMethods defaults to process.env", () => expect(Array.isArray(enabledMethods())).toBe(true));
  it.each([
    ["true when enabled", "text", "text,voice", true],
    ["false when absent", "photo", "text,voice", false],
    ["false when none enabled", "text", "", false],
  ] as const)("isMethodEnabled: %s", (_n, m, raw, want) => expect(isMethodEnabled(m, raw)).toBe(want));
  // Audit T2/P1: Next.js only inlines literal process.env.NEXT_PUBLIC_* reads.
  it("keeps NEXT_PUBLIC literal in public-flags.ts and wired into flags.ts", () => {
    const read = (f: string) => readFileSync(path.join(__dirname, f), "utf8");
    expect(read("public-flags.ts")).toContain("process.env.NEXT_PUBLIC_CAPTURE_METHODS");
    for (const f of ["flags.ts", "../capture-client.ts", "../../components/CaptureRow.tsx"]) {
      expect(read(f)).not.toContain("process.env.NEXT_PUBLIC_");
    }
    expect(read("flags.ts")).toContain("publicCaptureMethods()");
  });
  it("publicCaptureMethods parses identically to enabledMethods", () => {
    const raw = " Photo , text, barcode ";
    vi.stubEnv("NEXT_PUBLIC_CAPTURE_METHODS", raw);
    expect(publicCaptureMethods()).toBe(raw);
    expect(enabledMethods(publicCaptureMethods())).toEqual(enabledMethods(raw));
    expect(enabledMethods(publicCaptureMethods())).toEqual(["text", "photo"]);
  });
  it("publicCaptureMethods is undefined when unset", () => {
    vi.stubEnv("NEXT_PUBLIC_CAPTURE_METHODS", "");
    delete process.env.NEXT_PUBLIC_CAPTURE_METHODS;
    expect(publicCaptureMethods()).toBeUndefined();
    expect(enabledMethods(publicCaptureMethods())).toEqual([]);
  });
  it('publicFeatureScan is on only at exact "1"', () => {
    vi.stubEnv("NEXT_PUBLIC_FEATURE_SCAN", "");
    delete process.env.NEXT_PUBLIC_FEATURE_SCAN;
    expect(publicFeatureScan()).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_FEATURE_SCAN", "1");
    expect(publicFeatureScan()).toBe(true);
    for (const v of ["0", "true", "yes", ""]) {
      vi.stubEnv("NEXT_PUBLIC_FEATURE_SCAN", v);
      expect(publicFeatureScan()).toBe(false);
    }
  });
});
