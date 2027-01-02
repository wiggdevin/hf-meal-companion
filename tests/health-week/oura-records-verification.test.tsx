// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { disconnectOura } from "@/lib/health-client";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { combineNights } from "@/lib/health/combine-nights";
import { emptyDay } from "@/lib/health/daily";
import { recoveryWeek } from "@/lib/health/recovery-week";
import { addSignal, ringSamples, signalTypes, type RingDetail } from "@/lib/health/ring-signals";
import { answer } from "@/lib/health-week/answers";
import { importPreview } from "@/lib/health-week/import";
import type { Snapshot } from "@/lib/health-week/schema";
import { refreshDue } from "@/lib/oura/auto-refresh";
import { ringNights } from "@/lib/oura/details";
import { refreshOura, waitingForOura } from "@/lib/oura/sync-client";
import { NightEntry } from "@/components/health-week/Records";
import { healthConnectionStatus } from "@/components/settings/HealthConnectionsSection";

const baseSnapshot: Snapshot = {
  version: 1,
  name: "Routine",
  start: "2027-02-01",
  days: [],
  items: [],
  records: [
    { title: "Vitamin D lab", finding: "32 ng/mL", date: "2027-01-15", source: "Lab", status: "disputed" },
  ],
  habits: [],
  nights: [],
};

afterEach(() => {
  cleanup();
  unbindAccount();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Oura 17 canonical signals & CSV/JSON/OAuth dedup", () => {
  it("maps and round-trips all 17 canonical ring signals, deduplicates duplicate workouts, and strips provider IDs/time series", () => {
    const nights = ringNights({
      sleep: [{
        id: "provider-secret-id",
        day: "2027-02-05",
        type: "long_sleep",
        bedtime_end: "2027-02-05T07:15:00-08:00",
        total_sleep_duration: 27000,
        time_in_bed: 28800,
        deep_sleep_duration: 5400,
        rem_sleep_duration: 6000,
        light_sleep_duration: 15600,
        awake_time: 1800,
        efficiency: 94,
        average_hrv: 62,
        lowest_heart_rate: 51,
        average_breath: 14.5,
        heart_rate: { items: [55, 56, 57] },
      }],
      scores: [{ day: "2027-02-05", score: 86 }],
      activity: [{ day: "2027-02-05", steps: 9200, active_calories: 480, score: 84 }],
      readiness: [{ day: "2027-02-05", score: 82, temperature_deviation: -0.1 }],
      oxygen: [{ day: "2027-02-05", spo2_percentage: { average: 98.5 } }],
      stress: [{ day: "2027-02-05", stress_high: 1800, recovery_high: 7200, day_summary: "restored" }],
      resilience: [{ day: "2027-02-05", level: "solid" }],
      workouts: [
        { id: "w1", day: "2027-02-05", start_datetime: "2027-02-05T09:00:00Z", end_datetime: "2027-02-05T09:45:00Z", calories: 320 },
        // Duplicate workout ID must be ignored (not double counted)
        { id: "w1", day: "2027-02-05", start_datetime: "2027-02-05T09:00:00Z", end_datetime: "2027-02-05T09:45:00Z", calories: 320 },
      ],
    }, "2027-01-01", "2027-02-05", "America/Los_Angeles");

    expect(nights).toHaveLength(1);
    expect(nights[0].detail).toMatchObject({
      deep: 90,
      rem: 100,
      light: 260,
      awake: 30,
      efficiency: 94,
      sleepScore: 86,
      activityScore: 84,
      tempDelta: -0.1,
      spo2: 98.5,
      respiratoryRate: 14.5,
      stressHigh: 30,
      recoveryHigh: 120,
      stressSummary: "restored",
      resilience: "solid",
      workoutCount: 1,
      workoutMinutes: 45,
      workoutCalories: 320,
    });
    expect(JSON.stringify(nights[0])).not.toContain("provider-secret-id");
    expect(JSON.stringify(nights[0])).not.toContain("heart_rate");

    const samples = ringSamples(nights);
    expect(samples).toHaveLength(Object.keys(signalTypes).length);
    const rebuilt: RingDetail = {};
    for (const s of samples) {
      expect(addSignal(rebuilt, s.type, s.value, s.unit)).toBe(true);
    }
    expect(rebuilt).toEqual(nights[0].detail);
  });

  it("merges raw CSV import + raw Oura JSON import + OAuth synced rows without dropping fields and gives OAuth precedence", () => {
    const csvRaw = "date,sleep_minutes,hrv,pulse,readiness\n2027-02-05,440,58,,";
    const afterCsv = importPreview(csvRaw, baseSnapshot, "2027-02-05", "oura_sleep.csv").data;
    const jsonRaw = JSON.stringify({
      daily_readiness: [{ day: "2027-02-05", score: 81, temperature_deviation: 0.2 }],
      daily_spo2: [{ day: "2027-02-05", spo2_percentage: { average: 97.8 } }],
    });
    const afterJson = importPreview(jsonRaw, afterCsv, "2027-02-05", "oura_bundle.json").data;
    expect(afterJson.nights[0]).toMatchObject({
      date: "2027-02-05",
      sleep: 440,
      hrv: 58,
      readiness: 81,
      detail: { tempDelta: 0.2, spo2: 97.8 },
    });

    // OAuth-synced daily row overrides overlapping fields while preserving imported extras.
    const syncedRow = {
      ...emptyDay("2027-02-05"),
      readiness_score: 88,
      morning: { minutes: 460, hrv: 64, rhr: 50, inBed: 490, disputed: false, hrvSource: "oura", rhrSource: "oura", sleepSource: "oura" },
      detail: { deep: 92 },
    };
    const combined = combineNights([syncedRow], afterJson.nights);
    expect(combined).toHaveLength(1);
    expect(combined[0].readiness_score).toBe(88);
    expect(combined[0].morning?.hrv).toBe(64);
    expect(combined[0].morning?.hrvSource).toBe("oura");
    expect(combined[0].detail).toMatchObject({ deep: 92, tempDelta: 0.2, spo2: 97.8 });
  });
});

describe("Oura disconnect, race safety, offline, freshness, and private records guardrails", () => {
  it("clears stale pending lock on disconnect and 409, while preventing an older 409 from clearing a newer failed pull", async () => {
    const h = bindAccount("acct-oura-verif");
    markAccountReady(h);
    const bodyEvents = vi.fn();
    const syncEvents = vi.fn();
    window.addEventListener(BODY_CHANGED_EVENT, bodyEvents);
    window.addEventListener("jados:oura-synced", syncEvents);

    let resolveOlder!: (r: Response) => void;
    let resolveNewer!: (r: Response) => void;
    const fetcher = vi.fn()
      // 1) Older pull hangs, newer pull starts, older resolves 409, newer resolves 503
      .mockImplementationOnce(() => new Promise<Response>((r) => { resolveOlder = r; }))
      .mockImplementationOnce(() => new Promise<Response>((r) => { resolveNewer = r; }))
      // 2) Explicit disconnect clears lock & emits events
      .mockResolvedValueOnce(Response.json({ ok: true }))
      // 3) Standalone 409 clears its own lock
      .mockResolvedValueOnce(new Response(null, { status: 409 }));
    vi.stubGlobal("fetch", fetcher);

    const older = refreshOura(h, false);
    const newer = refreshOura(h, false);
    resolveOlder(new Response(null, { status: 409 }));
    await older;
    resolveNewer(new Response(null, { status: 503 }));
    await newer;
    // Older 409 must NOT have cleared the newer request's conservative lock!
    expect(waitingForOura(h)).toBe(true);

    await disconnectOura();
    expect(waitingForOura(h)).toBe(false);
    expect(bodyEvents).toHaveBeenCalledTimes(1);
    expect(syncEvents).toHaveBeenCalledTimes(1);

    const unlinked = await refreshOura(h, false);
    expect(unlinked.message).toMatch(/Connect Oura in Settings first/i);
    expect(waitingForOura(h)).toBe(false);

    expect(healthConnectionStatus("oura", [
      { id: "s1", kind: "oura", device_label: "Oura Ring", last_received_at: "2027-02-05T08:00:00Z", revoked: true },
    ], false)).toBe("Not linked");

    window.removeEventListener(BODY_CHANGED_EVENT, bodyEvents);
    window.removeEventListener("jados:oura-synced", syncEvents);
  });

  it("skips foreground auto-refresh while offline and never treats yesterday's reading as today's", () => {
    const h = bindAccount("acct-oura-offline");
    markAccountReady(h);
    vi.stubGlobal("navigator", { onLine: false });
    expect(refreshDue(h, "2027-02-05")).toBe(false);

    // Only yesterday's reading exists — today must still show as missing!
    const yesterdayOnly = [{
      ...emptyDay("2027-02-04"),
      readiness_score: 85,
      morning: { minutes: 455, hrv: 61, rhr: 51, inBed: 480, disputed: false, hrvSource: "oura", rhrSource: "oura", sleepSource: "oura" },
    }];
    const rec = recoveryWeek(yesterdayOnly, "2027-02-05");
    expect(rec.sleep).toBeNull();
    expect(rec.hrv.value).toBeNull();
    expect(rec.rhr.value).toBeNull();
    const reply = answer("how was my sleep today?", baseSnapshot, "2027-02-05", rec);
    expect(reply).toMatch(/Missing today/i);
  });

  it("keeps imported findings unverified, warns on disputed records, and avoids PAT or membership-free live sync promises", () => {
    const csv = "date,source,title,finding\n2027-02-01,Lab,Ferritin,42 ng/mL\n2027-02-01,Lab,Ferritin,42 ng/mL";
    const preview = importPreview(csv, baseSnapshot, "2027-02-05", "findings.csv");
    expect(preview.full).toBe(false);
    const ferritin = preview.data.records.filter((r) => r.title === "Ferritin");
    expect(ferritin).toHaveLength(1);
    expect(ferritin[0].status).toBe("unverified");

    const reply = answer("what does my vitamin d report say?", baseSnapshot, "2027-02-05", recoveryWeek([], "2027-02-05"));
    expect(reply).toContain("disputed");
    expect(reply).toMatch(/Check disputed findings before using them/i);

    render(<NightEntry s={baseSnapshot} today="2027-02-05" save={async () => true} linked={false} />);
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/inactive membership, use an export/i);
    expect(text).not.toMatch(/personal access token|\bPAT\b/i);
  });
});
