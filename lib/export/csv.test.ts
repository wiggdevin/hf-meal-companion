import { describe, expect, it } from "vitest";
import { csvDocument, escapeCell, ODBL_NOTICE, toCsv } from "./csv";

describe("csv", () => {
  it.each([
    ["formula leads", [["=1+1", "'=1+1"], ["+44 7700", "'+44 7700"], ["-5", "'-5"], ["@SUM(A1)", "'@SUM(A1)"]]],
    ["tab/CR/space before formula", [["\t=1+1", "'\t=1+1"], ["\tplain", "'\tplain"], ["\r=1+1", "\"'\r=1+1\""],
      [" =1+1", "' =1+1"], ["  @SUM(A1)", "'  @SUM(A1)"], ["\n-2+3", "\"'\n-2+3\""]]],
    ["LF and full-width leads", [["\nplain", "\"'\nplain\""], ["\uFF1D1+1", "'\uFF1D1+1"], ["\uFF0B1", "'\uFF0B1"],
      ["\uFF0D1", "'\uFF0D1"], [" \uFF20SUM(A1)", "' \uFF20SUM(A1)"]]],
    ["plain text", [[" rice", " rice"], ["rice =1", "rice =1"]]],
    ["quotes comma/quote/newline", [["rice, cooked", '"rice, cooked"'], ['he said "hi"', '"he said ""hi"""'],
      ["line one\nline two", '"line one\nline two"']]],
    ["prefixed formula with comma", [["=A1,B1", "\"'=A1,B1\""]]],
    ["null/undefined/primitives", [[null, ""], [undefined, ""], [0, "0"], [-5, "'-5"], [true, "true"]]],
  ])("escapeCell: %s", (_n, cases) => cases.forEach(([v, want]) => expect(escapeCell(v)).toBe(want)));
  it.each([
    ["header and CRLF rows", [{ local_date: "2026-09-10", tz: "America/Los_Angeles", note: "felt fine" },
      { local_date: "2026-09-11", tz: "America/Los_Angeles", note: "=bad" }], ["local_date", "tz", "note"],
      "local_date,tz,note\r\n2026-09-10,America/Los_Angeles,felt fine\r\n2026-09-11,America/Los_Angeles,'=bad\r\n"],
    ["header-only for no rows", [], ["a", "b"], "a,b\r\n"],
    ["empty cell for missing col", [{ a: 1 }], ["a", "b"], "a,b\r\n1,\r\n"],
  ])("toCsv: %s", (_n, rows, cols, want) => expect(toCsv(rows, cols)).toBe(want));
  it.each([
    ["header and CRLF rows", ["a", "b"], [[1, "x"], [2, null]], undefined, "a,b\r\n1,x\r\n2,\r\n"],
    ["prefixes formula cell", ["food_name"], [["=SUM(A1)"]], undefined, "food_name\r\n'=SUM(A1)\r\n"],
    ["appends notice comment", ["a"], [["x"]], [ODBL_NOTICE], `a\r\nx\r\n# ${ODBL_NOTICE}\r\n`],
    ["header-only for no rows", ["a", "b"], [], undefined, "a,b\r\n"],
  ])("csvDocument: %s", (_n, h, rows, notices, want) => expect(csvDocument(h, rows, notices)).toBe(want));
});
