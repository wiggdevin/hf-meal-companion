import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { entryFingerprint, fingerprintSource, type FingerprintInput } from "./fingerprint";

const base: FingerprintInput = {
  localDate: "2026-09-11", slot: "meal-1", eatenAt: "2026-09-11T12:03:00.000Z",
  items: [{ canonicalFoodId: "cat:1042", grams: 120 }, { canonicalFoodId: "cat:2011", grams: 30 }],
};
const g = (grams: number) => ({ ...base, items: [{ canonicalFoodId: "cat:1042", grams }] });
describe("fingerprint", () => {
  it("builds the §3.7 pre-image", () => {
    expect(fingerprintSource(base)).toBe("2026-09-11|meal-1|1987920|cat:1042:120,cat:2011:30");
  });
  it.each([
    ["ignores item order", { ...base, items: [...base.items].reverse() }, base],
    ["collapses jitter inside a 5 g bucket", g(101), g(102)],
    ["floors 102 g and 104 g into one 5 g bucket", g(102), g(104)],
    ["keeps entries in the same 15-minute bucket", { ...base, eatenAt: "2026-09-11T12:14:59.000Z" }, base],
  ])("%s", (_n, a, b) => expect(fingerprintSource(a)).toBe(fingerprintSource(b)));
  it("separates two coffees 20 minutes apart", () => {
    const coffee = { ...base, slot: "coffee", items: [{ canonicalFoodId: "cat:14209", grams: 240 }] };
    expect(fingerprintSource({ ...coffee, eatenAt: "2026-09-11T12:23:00.000Z" })).not.toBe(fingerprintSource(coffee));
  });
  it("hashes to lowercase hex sha256", async () => {
    const expected = createHash("sha256").update(fingerprintSource(base), "utf8").digest("hex");
    expect([await entryFingerprint(base), /^[0-9a-f]{64}$/.test(expected)]).toEqual([expected, true]);
  });
  it("gives two devices the same fingerprint", async () => {
    const laptop = { ...base, eatenAt: "2026-09-11T12:07:41.000Z",
      items: [{ canonicalFoodId: "cat:2011", grams: 31 }, { canonicalFoodId: "cat:1042", grams: 122 }] };
    expect(await entryFingerprint(laptop)).toBe(await entryFingerprint(base));
  });
});
