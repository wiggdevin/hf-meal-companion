import { describe, expect, it, vi } from "vitest";
import { readAnswerList, readAskedAnswer, readTypedAnswer } from "./typed-answer";
import type { extractOnboardingFacts } from "@/lib/onboarding/extract-client";

const NOW = new Date("2026-10-07T00:00:00.000Z");
const offline = (async (text: string, opts?: { callsUsed?: number; now?: Date }) => {
  const actual = await vi.importActual<typeof import("@/lib/onboarding/extract-client")>("@/lib/onboarding/extract-client");
  return actual.extractOnboardingFacts(text, { ...opts, online: false });
}) as typeof extractOnboardingFacts;

describe("readTypedAnswer", () => {
  it("reads bare US-unit answers, spoken heights, and short lists locally without extract calls", async () => {
    const extract = vi.fn();
    expect(await readTypedAnswer("34", "birthYear", { now: NOW, extract: extract as never }))
      .toEqual({ status: "ok", facts: { birthYear: 1992, confidence: { birthYear: 1 } }, callsUsed: 0 });
    expect(readAskedAnswer("5 10", "heightCm", NOW)).toEqual({ heightCm: 177.8, confidence: { heightCm: 1 } });
    expect(readAskedAnswer("165", "weightKg", NOW)).toEqual({ weightKg: 74.8, confidence: { weightKg: 1 } });
    expect(readAskedAnswer("170lbs", "weightKg", NOW)).toEqual({ weightKg: 77.1, confidence: { weightKg: 1 } });
    expect(readAskedAnswer("70", "birthYear", NOW)).toEqual({ birthYear: 1956, confidence: { birthYear: 1 } });
    for (const typed of ["6 foot", "6'", "5'10", "5' 10\"", "5ft 10in", "5 foot 10", "5-10", "70 in", '70"']) {
      expect(readAskedAnswer(typed, "heightCm", NOW)?.heightCm, typed).toBeGreaterThan(170);
    }
    expect(readAskedAnswer("10 foot", "heightCm", NOW)).toBeNull();
    expect(readAnswerList("34, 6'0\", 165", NOW)).toEqual({
      birthYear: 1992, heightCm: 182.9, weightKg: 74.8, confidence: { birthYear: 1, heightCm: 1, weightKg: 1 },
    });
    expect(readAnswerList("lose fat, 6", NOW)).toBeNull();
    expect(extract).not.toHaveBeenCalled();
  });

  it("reads opener sentences and lists via extract client, blocks health details, and flags unread", async () => {
    const s = await readTypedAnswer("I want to lose fat, I'm 34, 5'10 and 170 lb", null, { now: NOW, extract: offline });
    expect(s.status).toBe("ok");
    if (s.status === "ok") {
      expect(s.facts.goal).toBe("lose_fat");
      expect(s.facts.heightCm).toBeCloseTo(177.8, 0);
      expect(s.facts.weightKg).toBeCloseTo(77.1, 0);
    }
    const list = await readTypedAnswer("lose fat, 34, 5 10, 170 lb", null, { now: NOW, extract: offline });
    expect(list.status).toBe("ok");
    if (list.status === "ok") {
      expect(list.facts).toMatchObject({ goal: "lose_fat", birthYear: 1992, heightCm: 177.8, weightKg: 77.1 });
      expect(list.facts.confidence).toMatchObject({ birthYear: 1, heightCm: 1, weightKg: 1 });
    }
    const extract = vi.fn();
    expect((await readTypedAnswer("I have a peanut allergy", null, { extract: extract as never })).status).toBe("blocked");
    expect((await readTypedAnswer("I'm diabetic", "birthYear", { extract: extract as never })).status).toBe("blocked");
    expect(extract).not.toHaveBeenCalled();
    expect((await readTypedAnswer("hello there", null, { now: NOW, extract: offline })).status).toBe("unread");
  });
});

describe("a decimal comma in a height or weight", () => {
  it("is never read as an age", async () => {
    for (const text of ["82,5 kg", "70,5", "1,75", "1,75 m"]) {
      for (const asking of [null, "weightKg"] as const) {
        const read = await readTypedAnswer(text, asking, { now: NOW, extract: offline });
        expect(read.status === "ok" ? read.facts.birthYear : undefined, `${text} ${asking}`).toBeUndefined();
      }
    }
  });

  it.each([["30,70 kg", 1996, 70], ["25,80 kg", 2001, 80], ["34,65kg", 1992, 65], ["30,70 kg, 175 cm", 1996, 70]])(
    "keeps an age and a weight typed without a space: %s", async (text, birthYear, weightKg) => {
      const read = await readTypedAnswer(text, null, { now: NOW, extract: offline });
      expect(read.status === "ok" ? read.facts : null).toMatchObject({ birthYear, weightKg });
    });

  it("keeps real lists as lists", async () => {
    const extract = (async () => ({ status: "ok", facts: { confidence: {} }, callsUsed: 0 })) as never;
    const read = async (text: string) => { const r = await readTypedAnswer(text, null, { now: NOW, extract }); return r.status === "ok" ? r.facts : null; };
    for (const text of ["30, 170 lb", "30,170 lb"]) expect(await read(text), text).toMatchObject({ birthYear: 1996, weightKg: 77.1 });
    expect(await read("170,5 ft")).toMatchObject({ weightKg: 77.1, heightCm: 152.4 });
    expect(await read("34,5'10")).toMatchObject({ birthYear: 1992, heightCm: 177.8 });
    expect(await read("34,5 10")).toMatchObject({ birthYear: 1992, heightCm: 177.8 });
  });

  it.each(["34,5 FT", "34,5ft10", "34,6′0″", "34,5′10", "34,5-10", "170,5 FT", "5 ft 2,34", "5'2,34", "5 2,34", "5 feet, 2,34"])("never rewrites a list it could read: %s", async (text) => {
    const read = await readTypedAnswer(text, null, { now: NOW, extract: offline });
    expect(read.status === "ok" ? read.facts : null).toMatchObject(readAnswerList(text, NOW)!);
  });
});
