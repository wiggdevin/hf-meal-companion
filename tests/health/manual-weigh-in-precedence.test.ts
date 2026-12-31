/** T8 §2 header pill precedence: ingest sample > local typed weight > synced manual sample > none. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { NormalizedSample } from "@/lib/health/contract";
import { bodyMassSource, pillWeightLb, rollUpDay, withPhoneWeights } from "@/lib/health/daily";
import { lbToKg } from "@/lib/health/units";
import { dailyRow, DATE_SEP, TZ_LA } from "./_body_fixtures";

const weighIn = (kg: number, hour: string, sourceKind: string): NormalizedSample => ({
  type: "body_mass", value: kg, unit: "kg", start_time: `${DATE_SEP}T${hour}:00.000Z`,
  end_time: `${DATE_SEP}T${hour}:00.000Z`, tz: TZ_LA, device_label: sourceKind, source_kind: sourceKind,
});

describe("a day that holds both a scale reading and a typed one", () => {
  it.each<[string, NormalizedSample[], number, string]>([
    ["keeps ingest even when manual is newer", [weighIn(80, "14:00", "oura"), weighIn(77.111, "20:00", "manual")], 80, "oura"],
    ["uses manual when nothing ingested", [weighIn(77.111, "14:00", "manual")], 77.111, "manual"],
    ["takes latest of two ingest samples", [weighIn(80, "14:00", "oura"), weighIn(79.5, "16:00", "health_auto_export")],
      79.5, "health_auto_export"],
  ])("%s", (_name, samples, kg, kind) => {
    const day = rollUpDay(samples, TZ_LA);
    expect([day.body_mass_kg, day.provenance.body_mass?.kind]).toEqual([kg, kind]);
  });
});

describe("the header pill", () => {
  it.each<[string, number | null | undefined, "ingest" | "manual" | null | undefined, number | undefined, number | null]>([
    ["scale over typed", 80, "ingest", 170, 176.4],
    ["scale alone", 80, "ingest", undefined, 176.4],
    ["typed over synced manual copy", 77.111, "manual", 171, 171],
    ["typed with no sample", null, null, 170, 170],
    ["typed rounded with undefined sample", undefined, null, 169.55, 169.6],
    ["synced manual when nothing typed locally", 77.111, "manual", undefined, 170],
    ["none with nulls", null, null, undefined, null],
    ["none with undefineds", undefined, undefined, undefined, null],
    ["unknown source treated as ingest", 80, null, 170, 176.4],
  ])("%s", (_name, kg, src, localLb, expected) => {
    expect(pillWeightLb(kg, src, localLb)).toBe(expected);
  });
});

describe("the week with the weigh-ins this phone holds", () => {
  const row = (day: number, kg: number | null, kind: string) =>
    dailyRow(`2026-09-${day}`, kg === null ? {} : { body_mass_kg: kg, provenance: { body_mass: { kind, end: `2026-09-${day}T14:00:00.000Z` } } });
  const held = (...weights: [number, number | undefined][]) =>
    Object.fromEntries(weights.map(([day, weightLb]) => [`2026-09-${day}`, { date: `2026-09-${day}`, weightLb }]));
  const kilos = (rows: ReturnType<typeof withPhoneWeights>) => rows.map((d) => [d.local_date.slice(-2), d.body_mass_kg]);
  it("keeps the scale's reading, and puts a typed weight over an empty day and over its synced copy", () => {
    expect(kilos(withPhoneWeights([row(15, 80, "oura"), row(16, 77, "manual"), row(17, null, ""), row(18, 78, "manual")],
      held([15, 170], [16, 171], [17, 170], [18, undefined]), "2026-09-18"))).toEqual([["15", 80], ["16", 77.564], ["17", 77.111], ["18", 78]]);
  });
  it("moves an older copy on to today only for a newer weight, and never past today", () => {
    const old = [row(15, 80, "oura")];
    expect(kilos(withPhoneWeights(old, held([17, 170]), "2026-09-18"))).toEqual([["15", 80], ["16", null], ["17", 77.111], ["18", null]]);
    for (const none of [held(), held([14, 170]), held([17, undefined]), held([19, 170])]) expect(withPhoneWeights(old, none, "2026-09-18")).toEqual(old);
  });
});

describe("bodyMassSource, lbToKg, and daily_health view", () => {
  it("reads the recorded body_mass provenance kind, or null when missing", () => {
    const withProv = (kg: number, kind: string) =>
      dailyRow(DATE_SEP, { body_mass_kg: kg, provenance: { body_mass: { kind, end: `${DATE_SEP}T14:00:00.000Z` } } });
    expect([bodyMassSource(withProv(77.111, "manual")), bodyMassSource(withProv(80, "oura"))]).toEqual(["manual", "ingest"]);
    expect([bodyMassSource(undefined), bodyMassSource(dailyRow(DATE_SEP)), bodyMassSource(dailyRow(DATE_SEP, { body_mass_kg: 80 }))])
      .toEqual([null, null, null]);
  });
  it("lbToKg stores three decimals of kilograms", () => {
    expect([lbToKg(170), lbToKg(171)]).toEqual([77.111, 77.564]);
  });
  it("orders body_mass by source kind first in daily_health view", () => {
    const up = readFileSync("supabase/migrations/20261019090000_manual_weigh_in.sql", "utf8");
    expect(up).toContain("create or replace view daily_health with (security_invoker = true)");
    expect(up).toContain("array_agg(value order by (source_kind = 'manual'), start_time desc)");
    expect(up).toContain("filter (where type = 'body_mass')");
  });
});
