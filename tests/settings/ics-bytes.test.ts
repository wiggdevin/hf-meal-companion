/** The calendar export writes its bytes without Node's Buffer. The result must be the same, byte for byte. */
import { describe, expect, it } from "vitest";
import { foldLine, generateMealPlanIcs, icsDataUri } from "@/lib/ics";

const bytes = (text: string) => Buffer.from(text, "utf8");
/** The folding as it was with Buffer. */
function withBuffer(line: string): string {
  const all = bytes(line);
  if (all.length <= 75) return line;
  const out: string[] = [];
  for (let start = 0, limit = 75; start < all.length; limit = 74) {
    let end = Math.min(start + limit, all.length);
    while (end < all.length && (all[end]! & 0xc0) === 0x80) end--;
    out.push(all.subarray(start, end).toString("utf8"));
    start = end;
  }
  return out.join("\r\n ");
}
const dataUri = (ics: string) => `data:text/calendar;charset=utf-8;base64,${bytes(ics).toString("base64")}`;
// One to four bytes per character, a byte order mark and half an emoji.
const SAMPLES = ["Crème brûlée, 2 œufs; ", "Smörgås med ägg ", "鶏むね肉 ", "🥑🍳 ", "👩‍🍳 ", "\ufeffx", "\ud83e "];

describe("calendar bytes without Buffer", () => {
  it("folds long lines with accents and emoji at the same bytes", () => {
    for (const sample of SAMPLES) for (let length = 0; length <= 240; length++) {
      const line = `SUMMARY:${"a".repeat(length % 7)}${sample.repeat(40).slice(0, length)}`, folded = foldLine(line);
      expect(folded).toBe(withBuffer(line));
      for (const part of folded.split("\r\n")) expect(bytes(part).length).toBeLessThanOrEqual(75);
      expect(bytes(folded.replaceAll("\r\n ", "")).equals(bytes(line))).toBe(true);
    }
    expect(foldLine(`SUMMARY:${"é".repeat(40)}`)).toBe(`SUMMARY:${"é".repeat(33)}\r\n ${"é".repeat(7)}`);
  });

  it("encodes the file the same way", () => {
    const ics = generateMealPlanIcs({ now: new Date("2026-12-24T03:00:00Z"), mealsPerDay: 4 });
    expect(ics).toContain("BEGIN:VEVENT");
    for (const text of [ics, "", ...SAMPLES.map((s) => s.repeat(50))]) expect(icsDataUri(text)).toBe(dataUri(text));
    expect(icsDataUri("Crème 🥑")).toBe("data:text/calendar;charset=utf-8;base64,Q3LDqG1lIPCfpZE=");
  });
});
