import { describe, expect, it } from "vitest";
import { generateMealPlanIcs, icsDataUri } from "./ics";

const NOW = new Date("2026-09-07T12:00:00Z");
const gen = (opts?: Parameters<typeof generateMealPlanIcs>[0]) => generateMealPlanIcs({ now: NOW, ...opts });
const phys = (s: string) => s.replace(/\r\n$/, "").split("\r\n");
const L = (s: string) => phys(s).reduce<string[]>((o, l) => {
  if (l.startsWith(" ") && o.length) o[o.length - 1] += l.slice(1);
  else o.push(l);
  return o;
}, []);
const f = (s: string, k: string) => L(s).filter((l) => l.startsWith(`${k}:`)).map((l) => l.slice(k.length + 1));
const mins = (ts: string) => Number(ts.slice(9, 11)) * 60 + Number(ts.slice(11, 13));

describe("generateMealPlanIcs", () => {
  const ics = gen();
  const logical = L(ics);
  it.each([
    ["selected meal layout only", () => {
      const cal = gen({ mealsPerDay: 4 });
      expect(f(cal, "SUMMARY")).toEqual(["Meal 1", "Meal 2", "Meal 3", "Meal 4"]);
      expect(cal).not.toMatch(/Pre-training|refuel|Hot chocolate|SUMMARY:Coffee/i);
    }],
    ["valid VCALENDAR envelope", () => {
      expect([ics.startsWith("BEGIN:VCALENDAR\r\n"), ics.trimEnd().endsWith("END:VCALENDAR")]).toEqual([true, true]);
      ["VERSION:2.0", "CALSCALE:GREGORIAN", "PRODID:-//JADOS//meal-plan//EN", "X-WR-CALNAME:JADOS Meals"]
        .forEach((t) => expect(ics).toContain(t));
    }],
    ["CRLF line endings only", () => expect([ics.match(/(?<!\r)\n/), ics.includes("\r\n")]).toEqual([null, true])],
    ["folds lines at 75 octets", () => phys(ics).forEach((l) => expect(Buffer.byteLength(l, "utf8")).toBeLessThanOrEqual(75))],
    ["escapes commas and semicolons", () => logical.filter((l) => /^(SUMMARY|DESCRIPTION):/.test(l))
      .forEach((l) => expect(l.split(/:(.+)/)[1]).not.toMatch(/(?<!\\)[,;]/))],
    ["reminds every day of layout", () => expect(f(ics, "RRULE")).toEqual(Array(3).fill("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU"))],
    ["has no UNTIL or COUNT", () => expect(ics).not.toMatch(/UNTIL=|COUNT=/)],
    ["stable unique UID per slot", () => {
      const uids = f(ics, "UID");
      expect([uids.length > 0, new Set(uids).size]).toEqual([true, uids.length]);
      uids.forEach((uid) => expect(uid).toMatch(/^[a-z0-9-]+@meal-companion\.local$/));
    }],
    ["DTSTAMP and 15-min VALARM", () => {
      const [stamps, triggers] = [f(ics, "DTSTAMP"), f(ics, "TRIGGER")];
      expect(stamps.length > 0 && triggers.length > 0).toBe(true);
      stamps.forEach((s) => expect(s).toMatch(/^\d{8}T\d{6}Z$/));
      triggers.forEach((t) => expect(t).toBe("-PT15M"));
    }],
    ["15-minute event duration", () => {
      const i = logical.findIndex((l) => l.startsWith("DTSTART:"));
      expect(mins(logical[i + 1].slice(6)) - mins(logical[i].slice(8))).toBe(15);
    }],
    ["floating local times", () => logical.filter((l) => /^(DTSTART|DTEND):/.test(l)).forEach((l) => expect(l).not.toMatch(/Z|TZID/))],
    ["shifts every slot start time by offset", () => expect(f(gen({ shiftMinutes: -90 }), "DTSTART").map(mins))
      .toEqual(f(ics, "DTSTART").map((b) => ((mins(b) - 90) % 1440 + 1440) % 1440))],
    ["applies per-slot override then shiftMinutes", () => {
      const ls = L(gen({ slotTimes: { "meal-1": "12:30" }, shiftMinutes: 15 }));
      expect(ls.flatMap((l, i) => /^SUMMARY:Meal 1( —|$)/.test(l)
        ? [ls.slice(0, i).reverse().find((x) => x.startsWith("DTSTART:"))!.slice(17, 21)] : [])).toEqual(["1245"]);
    }],
    ["encodes a round-tripping base64 data URI", () => expect([
      icsDataUri(ics).startsWith("data:text/calendar;charset=utf-8;base64,"),
      Buffer.from(icsDataUri(ics).split(",")[1], "base64").toString("utf8"),
    ]).toEqual([true, ics])],
    ["never mentions applesauce", () => expect(ics.toLowerCase()).not.toContain("applesauce")],
  ])("%s", (_l, check) => check());
  it.each([
    ["clamps late shift to 23:59", { shiftMinutes: 330 }, ["20260101T133000", "20260101T180000", "20260101T235900"], "20260102T001400"],
    ["clamps early negative shift to 00:00", { shiftMinutes: -480 }, ["20260101T000000"], undefined],
    ["ends 23:55 meal at 00:10 next day", { slotTimes: { "meal-3": "23:55" } },
      [undefined, undefined, "20260101T235500"], "20260102T001000"],
  ])("%s", (_l, opts, expectedStarts, expectedLastEnd) => {
    const cal = gen(opts);
    expectedStarts.forEach((s, i) => { if (s) expect(f(cal, "DTSTART")[i]).toBe(s); });
    if (expectedLastEnd) expect(f(cal, "DTEND").at(-1)).toBe(expectedLastEnd);
  });
});
