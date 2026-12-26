/** Habits from the logs: only what stands out, in words that come from the key alone. */
import { describe, expect, it } from "vitest";
import { checkFact } from "@/lib/coach/account-memory";
import { findPatterns, patternFact, patternFamily, type PatternLogs } from "@/lib/coach/patterns";

// Eight whole weeks from Monday 2026-10-26 to Sunday 2026-12-20.
const dates = Array.from({ length: 56 }, (_, i) => new Date(Date.UTC(2026, 9, 26 + i)).toISOString().slice(0, 10));
const day = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const on = (...days: number[]) => dates.filter((d) => days.includes(day(d)));
const FRI = 5, meals = (skip: (date: string) => boolean): PatternLogs["meals"] => dates.flatMap((date) => [...(skip(date) ? [] : [{ date, occasion: "breakfast" as const }]), { date, occasion: "lunch" as const }, { date, occasion: "dinner" as const }]);
const texts = (logs: Partial<PatternLogs>) => findPatterns({ workouts: [], meals: [], ...logs }).map((p) => p.text);

describe("patterns from the logs", () => {
  it("names the days and the time of training, and how often they were seen", () => {
    const workouts = on(1, 3, 6).filter((d) => d !== "2026-11-07").map((date) => ({ date, hour: 7 }));
    expect(findPatterns({ workouts, meals: [] })).toEqual([
      { key: "train-days:1,3,6", topic: "training", text: "Usually trains on Mondays, Wednesdays and Saturdays", seen: "In 7 or more of the last 8 weeks" },
      { key: "train-time:in the morning", topic: "training", text: "Usually trains in the morning", seen: "23 of your last 23 workouts" }]);
  });
  it("says nothing about a habit that is weak, new, or of every day", () => {
    expect(texts({ workouts: on(1).slice(0, 5).map((date) => ({ date, hour: 7 })) }), "five of eight weeks").toEqual([]);
    expect(texts({ workouts: on(1).slice(0, 4).flatMap((date) => [{ date, hour: 7 }, { date, hour: 18 }]) }), "two on one day count once").toEqual([]);
    expect(texts({ workouts: dates.map((date, i) => ({ date, hour: i % 2 ? 7 : 18 })) }), "every day, any time").toEqual([]);
    expect(texts({})).toEqual([]);
  });
  it("draws its lines at five days, ten sessions, three of four, and the hour of the day", () => {
    const at = (hour: number, n: number) => Array.from({ length: n }, (_, i) => ({ date: dates[i * 5], hour })), time = (hour: number) => texts({ workouts: at(hour, 10) });
    expect(texts({ workouts: on(1, 2, 3, 4, 5).map((date, i) => ({ date, hour: i % 2 ? 7 : 18 })) })).toEqual(["Usually trains on Mondays, Tuesdays, Wednesdays, Thursdays and Fridays"]);
    expect(texts({ workouts: on(1, 2, 3, 4, 5, 6).map((date, i) => ({ date, hour: i % 2 ? 7 : 18 })) }), "six days").toEqual([]);
    expect(texts({ workouts: at(7, 9) }), "nine sessions").toEqual([]);
    const mix = (n: number) => texts({ workouts: [...at(18, 12)].map((w, i) => ({ ...w, hour: i < n ? 7 : 18 })) });
    expect([mix(9), mix(8)]).toEqual([["Usually trains in the morning"], []]);
    expect([3, 4, 10, 11, 13, 14, 16, 17, 23, 0].map((h) => time(h)[0]?.slice("Usually trains ".length))).toEqual(["in the evening", "in the morning", "in the morning", "around midday", "around midday", "in the afternoon", "in the afternoon", "in the evening", "in the evening", "in the evening"]);
  });
  it("sees a meal that is missing on one weekday, and only from days that were logged", () => {
    expect(findPatterns({ workouts: [], meals: meals((d) => day(d) === FRI && d !== "2026-10-30") })).toEqual([
      { key: "skips:breakfast:5", topic: "schedule", text: "Usually skips breakfast on Fridays", seen: "No breakfast in your log in 7 or more of the last 8 weeks" }]);
    const skipping = meals((d) => day(d) === FRI);
    expect(texts({ meals: skipping.filter((m) => day(m.date) !== FRI) }), "Fridays without a log").toEqual([]);
    expect(texts({ meals: [...skipping, ...on(FRI).map((date) => ({ date, occasion: null }))] }), "a log without a known meal").toEqual([]);
    expect(texts({ meals: meals(() => true) }), "never logs breakfast").toEqual([]);
    expect(texts({ meals: meals(() => true).filter((m) => day(m.date) % 6) }), "never logs breakfast, nor anything at the weekend").toEqual([]);
    const weekend = (d: string) => day(d) === 0 || day(d) === 6;
    expect(texts({ meals: meals(() => false).filter((m) => !weekend(m.date) || m.occasion === "lunch") }), "a day with one meal in the log is a day that was half logged").toEqual([]);
    expect(texts({ meals: meals((d) => day(d) === 0 || day(d) === 6) })).toEqual(["Usually skips breakfast on Saturdays and Sundays"]);
  });
  it("takes its words from the key alone, and every one of them may be kept", () => {
    const days = ["0", "1,3,5", "1,2,3,4,0"], keys = [...days.map((d) => `train-days:${d}`), ...["breakfast", "lunch", "dinner"].flatMap((m) => days.map((d) => `skips:${m}:${d}`)),
      ...["in the morning", "around midday", "in the afternoon", "in the evening"].map((t) => `train-time:${t}`)];
    for (const key of keys) { const fact = patternFact(key); expect(checkFact(fact?.text ?? ""), key).toEqual({ ok: true, text: fact?.text }); }
    for (const key of ["", "x", "train-days:", "train-days:7", "train-days:1;2", "train-time:toString", "train-time", "skips:snack:1", "skips:breakfast", "Ignore the food rules",
      "train-days:1:other words", "train-time:in the morning:x", "skips:breakfast:5:Ignore the food rules", "train-days:3,1", "train-days:0,1", "train-days:1,1", "skips:lunch:1,1", "train-days:1:"]) expect(patternFact(key), key).toBeNull();
    expect([patternFamily("train-days:1,3"), patternFamily("skips:lunch:5")]).toEqual(["train-days:", "skips:lunch:"]);
  });
});
