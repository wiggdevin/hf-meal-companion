/** T3 & #89: WeekGrid static day links, neutral empty-day dots, parseUrlDate, and viewedDateFromSearch. */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import WeekGrid from "@/components/week/WeekGrid";
import { resolveDay } from "@/lib/resolve";
import { loadStore } from "@/lib/store";
import { parseUrlDate, viewedDateFromSearch } from "@/lib/url-date";

const WEEK = ["2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10", "2026-09-11", "2026-09-12", "2026-09-13"];
const renderWeek = () => renderToStaticMarkup(<WeekGrid days={WEEK.map((d) => resolveDay(loadStore(), d))} stored={{}} today="2026-09-09" />);

describe("WeekGrid links and empty-day indicator", () => {
  it("renders seven /?d= day links with computed labels and neutral unplanned dots", () => {
    const markup = renderWeek();
    expect(markup.match(/role="listitem"/g)).toHaveLength(7);
    for (const d of WEEK) expect(markup).toContain(`href="/?d=${d}"`);
    expect(markup).toContain('aria-label="Mon 7 Sep, unplanned"');
    expect(markup).toContain('aria-label="Wed 9 Sep, unplanned"');
    expect(markup.slice(markup.indexOf('href="/?d=2026-09-07"'), markup.indexOf('href="/?d=2026-09-08"'))).toContain("Not planned");
    const dot = markup.slice(markup.indexOf('href="/?d=2026-09-13"')).match(/background:([^;"]+)/)?.[1];
    expect(dot).toBe("rgba(0,0,0,0.12)");
  });
});

describe("parseUrlDate and viewedDateFromSearch", () => {
  it("accepts valid ISO dates including leap day and rejects malformed ones", () => {
    expect([parseUrlDate("2026-09-08"), parseUrlDate("2024-02-29")]).toEqual(["2026-09-08", "2024-02-29"]);
    for (const bad of ["2026-02-30", "2026-13-01", "2026-00-10", "2026-9-8", "20260908", "", null]) {
      expect(parseUrlDate(bad)).toBeNull();
    }
    expect(viewedDateFromSearch("?d=2026-09-08", "2026-09-12")).toBe("2026-09-08");
    expect(viewedDateFromSearch("?d=2026-02-30", "2026-09-12")).toBe("2026-09-12");
    expect(viewedDateFromSearch("", "2026-09-12")).toBe("2026-09-12");
  });
});
