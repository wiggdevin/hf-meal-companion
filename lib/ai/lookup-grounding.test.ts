import { describe, expect, it } from "vitest";
import { filterGroundedAnswer, REDACTED } from "@/lib/ai/lookup-grounding";

const PAGE = { uri: "https://example.com/a", title: "Example A" };
/** Gemini grounds one part of the answer, with its start and end counted in UTF-8 bytes. A start of 0 can be missing. */
const filter = (text: string, grounded: string, omitZero = false) => {
  const startIndex = Buffer.byteLength(text.slice(0, text.indexOf(grounded))), endIndex = startIndex + Buffer.byteLength(grounded);
  return filterGroundedAnswer(text, { groundingChunks: [{ web: PAGE }], groundingSupports: [
    { segment: { ...(omitZero && startIndex === 0 ? {} : { startIndex }), endIndex }, groundingChunkIndices: [0] }] });
};

describe("which numbers a web lookup may state", () => {
  it.each([
    ["accents and a long dash", "Crème brûlée is a custard — baked, then torched. ", "294 kcal per 100 g."],
    ["a curly apostrophe and a short dash", "It’s strained – thick. ", "97 kcal per 100 g."],
    ["plain letters", "One serving is small. ", "250 kcal per bar."],
  ])("keeps a sourced number after %s", (_name, before, sourced) => {
    expect(filter(before + sourced, sourced)).toMatchObject({ text: before + sourced, sources: [PAGE] });
  });

  it.each([
    ["accents and long dashes", "Crème brûlée — a café classic — has 294 kcal.", " 9 g protein."],
    ["curly apostrophes", "Greek yogurt’s strained – thick, tangy – at 97 kcal.", " 9 g protein."],
    ["plain letters", "One serving is 250 kcal.", " 9 g protein."],
  ])("removes a number with no source that follows a sourced sentence with %s", (_name, sourced, after) => {
    expect(filter(sourced + after, sourced).text).toBe(`${sourced} ${REDACTED} protein.`);
  });

  it("does not let a sentence in a later part vouch for a number in the first part", () => {
    const support = { segment: { partIndex: 1, endIndex: 30 }, groundingChunkIndices: [0] };
    expect(filterGroundedAnswer("A bar has 250 kcal. It is sweet.", { groundingChunks: [{ web: PAGE }], groundingSupports: [support] }).text)
      .toBe(`A bar has ${REDACTED}. It is sweet.`);
  });

  it("reads a missing start as the beginning of the answer", () => {
    expect(filter("A bar has 250 kcal. It has 9 g protein.", "A bar has 250 kcal.", true).text).toBe(`A bar has 250 kcal. It has ${REDACTED} protein.`);
  });
});
