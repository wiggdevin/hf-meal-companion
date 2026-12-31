import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { bodyMetricSeries } from "@/components/BodyDashboard";
import WeightTrend, { toWeightUnit } from "@/components/WeightTrend";
import { formatWeekWeight } from "@/app/week/page";
import { formatWeight, kgToLb } from "@/lib/health/units";
import { expectText, healthRow } from "./_fixtures";

describe("weight display units", () => {
  it("formats, builds Body series, converts trend, renders label, and formats Week weight", () => {
    expect([formatWeight(57.6, "lb"), formatWeight(57.6, "kg")]).toEqual(["127 lb", "57.6 kg"]);
    expect(kgToLb(57.6)).toBeCloseTo(126.99, 2);
    const row = healthRow("2026-09-20", { body_mass_kg: 57.6 });
    expect(bodyMetricSeries([row], "lb")[0]).toMatchObject({ value: "127 lb", points: [127] });
    expect(bodyMetricSeries([row], "kg")[0]).toMatchObject({ value: "57.6 kg", points: [57.6] });
    expect([toWeightUnit([57.6, null], "kg"), toWeightUnit([57.6, null], "lb")]).toEqual([[57.6, null], [127, null]]);
    expectText(renderToStaticMarkup(createElement(WeightTrend, {
      status: "estimating", weighInCount: 20, trendKg: [57.6, 57.5], endsOn: "2026-09-20", unit: "kg",
    })), ["Weight trend in kilograms", "A 20-day average, in kilograms."]);
    expect([formatWeekWeight(150, "lb"), formatWeekWeight(150, "kg")]).toEqual(["150 lb", "68 kg"]);
  });
});
