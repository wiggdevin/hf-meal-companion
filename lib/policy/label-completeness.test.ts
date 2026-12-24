import { describe, expect, it } from "vitest";
import { labelFindings } from "@/lib/policy/allergens";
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
    ["(b) cropped 'May contain' after a named 'Contains' fails", "Water, sugar, salt. Contains: soy. May contain", false],
    ["(b) cropped 'May contain.' after a named 'Contains' fails", "Water, sugar, salt. Contains: soy. May contain.", false],
    ["(b) two named clauses pass", "Water, sugar, salt. Contains: soy. May contain milk", true],
    ["(b) cropped 'contains less than' fails", "Water, sugar, salt, contains less than", false],
    ["(b) '(contains milk)' inside an open list fails", "Water, natural flavor (contains milk), rice flour, salt", false],
    ["(b) '[contains milk]' inside an open list fails", "Water, natural flavor [contains milk], rice flour, salt", false],
    ["(b) '(contains milk)' inside a finished list passes", "Water, natural flavor (contains milk), rice flour, salt.", true],
    ["(b) list cut off inside brackets fails", "Water, rice flour, natural flavor (contains milk", false],
    ["(b) list that starts inside a bracket fails", "milk), rice flour, salt.", false],
    ["(b) cropped 'May' fails", "Water, sugar, salt. Contains: soy. May", false],
    ["(b) clause cropped after 'and' fails", "Water, sugar, salt. Contains: soy and", false],
    ["(b) list that ends in 'vitamin A.' passes", "Water, rice flour, vitamin A.", true],
    ["(b) trailing dots fail", "Water, sugar, salt...", false],
    ["(b) clause that runs over a line break fails without a period", "Water, natural flavor contains milk,\nrice flour, salt", false],
    ["(b) wrapped list with a period passes", "Water, rice flour,\nsalt. Contains: soy,\nmilk.", true],
    ["(b) unnamed '(May contain).' fails", "Water, rice flour, salt. (May contain).", false],
    ["(b) bracketed source inside the clause passes", "Water, rice flour, salt. Contains: milk (whey)", true],
    ["(b) a bracket after the period does not end a list", "Water, rice flour, salt. (soy)", false],
    ["(b) a 'Contains' line with no list before it fails", "Contains milk, soy, wheat", false],
    ["(b) a 'Contains' line with a period and no list before it fails", "Contains: milk, soy, wheat.", false],
    ["(b) a 'May contain' line with a period and no list before it fails", "May contain: milk, soy, wheat.", false],
    ["(b) a 'May contain' line cut at its start fails", "or may contain milk, soy, wheat.", false],
    ["(b) a wrapped list with two clauses in it fails", "Water, natural flavor contains milk,\nrice flour contains soy, salt", false],
    ["(b) a new list with its own clause fails", "Water, sugar, salt. Contains: milk. Rice flour contains soy, salt", false],
    ["(b) a second clause on the same line passes", "Water, sugar, salt. Contains: milk. May contain: nuts", true],
    ["(b) a second clause on its own line passes", "Water, sugar, salt.\nContains: milk\nMay contain: nuts", true],
    ...["milk and\n", "milk and. ", "milk and; ", "milk,\n", "milk&\n", "milk and\n(", "milk,\n*"].map((stop): [string, string, boolean] =>
      [`(b) clause that stops at '${stop.trim()}' before the next clause fails`, `Water, sugar, salt.\nContains: ${stop}May contain: soy${stop.endsWith("(") ? ")" : ""}.`, false]),
    ...["milk/ May contain soy.", "milk& May contain soy.", "milk/.", "milk&.", "milk (soy/).", "milk and (May contain: soy)."].map((end): [string, string, boolean] =>
      [`(b) a clause that is not finished fails: '${end}'`, `Water, sugar, salt. Contains: ${end}`, false]),
    ["(b) a bracket that stays open fails, also with a final period", "Water, sugar, salt. Contains: milk (soy.", false],
    ...["milk(,\nMay contain: soy).", "milk[-\nMay contain: soy]."].map((end): [string, string, boolean] =>
      [`(b) a bracket never hides the mark before a line break: '${end}'`, `Water, sugar, salt. Contains: ${end}`, false]),
    ["(b) a clause in brackets after a comma passes", "Water, sugar, salt, (contains milk).", true],
    ["(b) a clause in brackets after a finished one passes on the same line", "Water, sugar, salt. Contains: milk (May contain: soy).", true],
    ["(b) a list that stops at 'and' before its clause fails", "Water, sugar, salt and\nContains: milk.", false],
    ["(b) clauses split by a semicolon and a new line pass", "Water, sugar, salt. Contains: wheat, soy;\nMay contain: milk.", true],
    ["(b) a clause in brackets on its own line passes", "Water, sugar, salt.\nContains: milk\n(May contain: soy)", true],
    ["(b) 'contains ... and may contain' in one sentence passes", "Water, sugar, salt. Contains milk and may contain soy", true],
    ["(b) 'contains' in the middle of an item does not end the list", "Water, natural flavor contains milk, soy lecithin", false],
    ["(b) the same list with a period passes", "Water, natural flavor contains milk, soy lecithin.", true],
    ["(b) a clause on its own line passes without a period", "Water, sugar, salt\nContains milk", true],
    ["(b) a clause with a star on its own line passes without a period", "Water, sugar, salt.\n*Contains milk", true],
    ["(b) a clause in an item before the list's own clause passes", "Sugar, butter contains milk, salt.\nContains: milk", true],
    ["(b) a clause after a comma passes without a period", "Water, sugar, salt, contains milk", true],
    ["(b) a clause after a semicolon passes without a period", "Water, sugar, salt; contains milk", true],
    ["(b) a clause with a colon passes without a period", "Water, sugar, salt contains: milk", true],
    ["(b) brackets of two kinds that do not match fail", "Water, rice flour (sugar], salt.", false],
    ["(b) crossed brackets fail", "Water, (sugar [salt), soy].", false],
    ["(b) brackets of two kinds that match pass", "Water, rice flour (sugar [salt]), soy.", true],
    // Safe side: a declaration that wraps before the next clause asks for a check, because it can be a wrapped list.
    ["(b) a wrapped clause before another clause fails without a final period", "Water, sugar, salt. Contains: wheat,\nmilk and eggs. May contain: soy", false],
    ["(b) a nut group in brackets passes", "Water, sugar, salt. May contain: nuts (almonds, brazil).", true],
    ["(b) a list in brackets passes", "(Water, sugar, salt).", true],
    ["(b) a wrapped list with a bracketed clause after it fails", "Water, natural flavor contains milk,\nrice flour (contains soy), salt", false],
    ["(b) text without an end after the clause fails", "Water, sugar, salt. Contains: milk. Rice flour, soy", false],
    ["(b) text with an end after the clause passes", "Water, sugar, salt. Contains: milk. Rice flour, soy.", true],
    ["(b) dots inside the list fail", "Water, sugar... rice flour, salt.", false],
    ["(b) an ellipsis inside the list fails", "Water, sugar… rice flour, salt.", false],
    ...[";", ":", "/", "-", "–", "&"].map((end): [string, string, boolean] => [`(b) clause that stops at '${end}' fails`, `Water, sugar, salt. Contains: milk${end}`, false]),
    ...["milk and a", "almonds, brazil", "almonds, pine"].map((end): [string, string, boolean] => [`(b) clause that stops at '${end}' fails`, `Water, sugar, salt. Contains: ${end}`, false]),
    ["(b) clause that ends in 'pine nuts' passes", "Water, sugar, salt. Contains: brazil nuts, pine nuts", true],
    ["(c) two items fail floor", "Water, sugar.", false],
    ["(c) three items pass once terminated", "Water, rice flour, salt.", true],
    ["(d) empty item from double comma fails", "Water, , salt.", false],
    ["(d) bilingual gloss fails", "Agua con sal (salt), leche con arroz (rice), sugar.", false],
  ])("%s", (_l, text, expected) => expect(verbatim(text)).toBe(expected));
  it("a label that was cut off never clears an allergen it does not name", () => {
    const outcome = (allergen: string, text: string) => labelFindings([allergen], text).map((f) => f.outcome);
    expect(outcome("peanut", "Water, sugar, salt. Contains: soy. May contain")).toEqual(["unknown"]);
    expect(outcome("soy", "Water, natural flavor (contains milk), rice flour, salt")).toEqual(["unknown"]);
    expect(outcome("peanut", "Water, sugar, salt. Contains: soy. May contain milk.")).toEqual(["absent"]);
  });
  it("(a) non-verbatim fails", () => expect(isCompleteLabelStatement({ text: COMPLETE, verbatim: false })).toBe(false));
  it("(e) lossy fails", () => expect(isCompleteLabelStatement({ text: COMPLETE, verbatim: true, lossy: true })).toBe(false));
  it("null, empty and whitespace fail", () => {
    for (const text of [null, "", "  "]) expect(verbatim(text)).toBe(false);
  });
});
