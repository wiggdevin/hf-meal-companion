import { describe, expect, it } from "vitest";
import { isCompleteLabelStatement } from "@/lib/policy/label-completeness";

const COMPLETE = "Sugar, salt, natural flavor. Contains: soy.";
const verbatim = (text: string | null) => isCompleteLabelStatement({ text, verbatim: true });

describe("isCompleteLabelStatement", () => {
  it.each<[string, string | null, boolean]>([
    ["garbled token '???' fails", "Water, ???, salt.", false],
    ["unrecognized word 'leche' fails", "Sugar, leche salt water.", false],
    ["garbled token beside real word fails", "Water, ??? salt, sugar.", false],
    ["cropped 'may contain' fails", "Water, sugar, may contain", false],
    ["cropped 'Contains.' fails", "Water, sugar, salt, natural flavor. Contains.", false],
    ["cropped 'May contain.' fails", "Water, sugar, salt. May contain.", false],
    ["single word fails floor", "Water", false],
    ["terminated 3-item statement with Contains passes", COMPLETE, true],
    ["(b) final period terminates 3-item list", "Water, rice flour, salt.", true],
    ["(b) no terminator fails", "Water, rice flour, salt", false],
    ["(b) named 'May contain' terminates", "Water, rice flour, salt. May contain milk", true],
    ["(b) trailing '!' is not a terminator", "Water, rice flour, salt!", false],
    ["(b) unnamed 'Contains.' is not a terminator", "Water, rice flour, salt. Contains.", false],
    ["(c) two items fail floor", "Water, sugar.", false],
    ["(c) three items pass once terminated", "Water, rice flour, salt.", true],
    ["(d) empty item from double comma fails", "Water, , salt.", false],
    ["(d) bilingual gloss fails", "Agua con sal (salt), leche con arroz (rice), sugar.", false],
  ])("%s", (_l, text, expected) => expect(verbatim(text)).toBe(expected));
  it("(a) non-verbatim fails", () => expect(isCompleteLabelStatement({ text: COMPLETE, verbatim: false })).toBe(false));
  it("(e) lossy fails", () => expect(isCompleteLabelStatement({ text: COMPLETE, verbatim: true, lossy: true })).toBe(false));
  it("null, empty and whitespace fail", () => {
    for (const text of [null, "", "  "]) expect(verbatim(text)).toBe(false);
  });
});
