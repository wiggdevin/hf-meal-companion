import { describe, expect, it } from "vitest";
import { backTarget } from "./beat-history";

const ORDER = ["opener", "facts", "week", "safety", "pace", "day", "minor"] as const;
type Beat = (typeof ORDER)[number];

describe("backTarget", () => {
  it("goes to the last beat shown, so a skipped beat is never reopened", () => {
    expect(backTarget<Beat>(["opener", "facts", "week", "safety"], "day", ORDER))
      .toEqual({ target: "safety", rest: ["opener", "facts", "week"] });
    // The pace was skipped (a held account): Back from "day" is the safety round, not the pace.
    expect(backTarget<Beat>(["facts", "safety"], "day", ORDER)?.target).toBe("safety");
  });

  it("skips the current beat and any never-beat in the history", () => {
    expect(backTarget<Beat>(["facts", "minor", "day"], "day", ORDER, ["minor"]))
      .toEqual({ target: "facts", rest: [] });
  });

  it("with no history (a resumed draft) falls back to the beat before in the order", () => {
    expect(backTarget<Beat>([], "week", ORDER)).toEqual({ target: "facts", rest: [] });
    expect(backTarget<Beat>([], "opener", ORDER)).toBeNull();
  });
});
