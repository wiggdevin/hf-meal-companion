import { describe, expect, it } from "vitest";
import { ENGINE_VERSION, estimateExpenditure, fromDayNumber, HELD_LOOKBACK_DAYS, toDayNumber } from "@/lib/expenditure";
import { buildScenario, replayScenario, SCENARIOS, START_DATE, toScenarioDay, type Scenario } from "@/lib/expenditure.fixtures";
import { flat, night, sine, withEnv } from "./_fixtures";

describe("step F adaptive — gain, wrong priors, determinism and spikes", () => {
  const flat2k = flat("flat-2000", 9006, 2000);
  it.each([[1600, "20% low"], [2400, "20% high"], [1400, "30% low"], [2600, "30% high"]])(
    "seed %s (%s) converges to exact truth from day 42", (seed) => {
      expect(night(flat2k, 14, seed, 1338)).toMatchObject({ tdeeKcal: seed, dataWeight: 0 });
      expect(night(flat2k, 28, seed, 1338).tdeeKcal).toBe(seed + (2000 - seed) / 2);
      for (const d of [42, 50, 60, 90]) {
        expect(night(flat2k, d, seed, 1338), `day ${d}`).toMatchObject({ tdeeKcal: 2000, dataWeight: 1 });
      }
    });

  it("tracks gain, flags 30%-low seed, resists row order/interleaving and 1.5 kg spikes", () => {
    const gain = flat("known-gain", 9005, 2000, { intake: () => 2400 });
    const d28 = night(gain, 28, 1800, 1338), d42 = night(gain, 42, 1800, 1338);
    expect(d28).toMatchObject({ dataWeight: 0.5, tdeeKcal: 1900, observedLongKcal: 2000 });
    expect(d42).toMatchObject({ status: "estimating", phase: "adaptive", dataWeight: 1, tdeeKcal: 2000, observedLongKcal: 2000 });
    expect((d42.weightTrendKg as number) - (d28.weightTrendKg as number)).toBeCloseTo((14 * 400) / 7700, 2);
    const nGain = buildScenario({ label: "gain-noisy", seed: 9007, tdee: () => 2000, intake: () => 2400 });
    const nLoss = buildScenario({ label: "loss-noisy", seed: 9008, tdee: () => 2350, intake: () => 1800 });
    for (const day of [50, 60]) {
      expect(Math.abs((night(nGain, day, 1800, 1338).tdeeKcal as number) - 2000), `gain ${day}`).toBeLessThanOrEqual(60);
      expect(Math.abs((night(nLoss, day, 2100, 1338).tdeeKcal as number) - 2350), `loss ${day}`).toBeLessThanOrEqual(60);
    }
    expect(night(flat2k, 28, 1400, 1338)).toMatchObject({ reviewFlag: "far_from_seed", proposalEligible: false, tdeeKcal: 1700 });
    expect([night(flat2k, 28, 2600, 1338).reviewFlag, night(flat2k, 28, 1600, 1338).reviewFlag]).toEqual([null, null]);

    const a = buildScenario({ label: "account-a", seed: 4242, tdee: () => 2200, intake: () => 2050 });
    const b: Scenario = { ...a, label: "account-b", intake: [...a.intake].reverse().map((d) => ({ ...d })),
      weighIns: [...a.weighIns, ...a.weighIns].reverse().map((w) => ({ ...w })) };
    const runsA = replayScenario(a, { seedKcal: 2100, bmrKcal: 1450 });
    expect([replayScenario(b, { seedKcal: 2100, bmrKcal: 1450 }).map((r) => r.result),
      runsA.filter((r) => r.result.tdeeKcal !== null).length > 90]).toEqual([runsA.map((r) => r.result), true]);
    const mine = buildScenario({ label: "mine", seed: 77, tdee: () => 2000, intake: () => 2000 });
    const other = buildScenario({ label: "other", seed: 78, tdee: () => 2600, intake: () => 1900 });
    const inp = (s: Scenario, seedKcal: number) => ({ asOf: s.asOf, weighIns: s.weighIns, intake: s.intake, seedKcal, bmrKcal: 1400 });
    const before = estimateExpenditure(inp(mine, 1800)), between = estimateExpenditure(inp(other, 2900));
    expect([estimateExpenditure(inp(mine, 1800)), between.tdeeKcal !== before.tdeeKcal]).toEqual([before, true]);
    const spike = replayScenario(flat("spike", 1002, 2130, { artefactKg: (d) => (d === 70 ? 1.5 : 0) }));
    const base = replayScenario(flat("spike-control", 1002, 2130));
    spike.forEach(({ date, result: x }, i) => {
      const y = base[i].result;
      expect(x.proposalEligible, date).toBe(y.proposalEligible);
      if (x.tdeeKcal === null || y.tdeeKcal === null) expect(x.tdeeKcal).toBe(y.tdeeKcal);
      else expect(Math.abs(x.tdeeKcal - y.tdeeKcal), date).toBeLessThanOrEqual(10);
    });
    expect(spike.filter((r) => toScenarioDay(r.date) > 70 && toScenarioDay(r.date) <= 84
      && r.result.proposalEligible).length).toBeGreaterThan(0);
  });
});

describe("step F trust — 28-phase cycles, R8 gaps, DST zones and pinned replay", () => {
  it.each([[1900, 50], [1900, 70], [2300, 50], [2300, 70]])(
    "seed %s, stop day %s: holds 2,100 in lookback then falls back to seed", (seed, stop) => {
      const runs = replayScenario(flat(`gap-${stop}`, 1, 2100, { logged: (d) => d < stop }), { seedKcal: seed, bmrKcal: 1400 });
      const after = runs.filter((r) => toScenarioDay(r.date) > stop);
      const firstHeld = after.findIndex((r) => r.result.status === "held");
      expect([runs.filter((r) => toScenarioDay(r.date) <= stop).at(-1)?.result, firstHeld > 0, after.at(-1)?.result])
        .toEqual([expect.objectContaining({ status: "estimating", tdeeKcal: 2100 }), true,
          expect.objectContaining({ status: "held", tdeeKcal: seed })]);
      after.forEach((r, i) => {
        expect(["estimating", "held"], r.date).toContain(r.result.status);
        if (i < firstHeld + HELD_LOOKBACK_DAYS) expect(r.result.tdeeKcal, r.date).toBe(2100);
      });
    });

  it("handles all 28 cycle phases, noisy held nights, and runtime TZ invariance", () => {
    let eligible = 0;
    for (let phase = 0; phase < 28; phase += 1) {
      const s = buildScenario({ label: `phase-${phase}`, seed: 9200 + phase, tdee: () => 2130,
        intake: () => 2130, artefactKg: sine(1.2, 28, phase) });
      for (const day of [42, 56, 84, 119]) {
        const r = night(s, day, 1873, 1338), err = Math.abs((r.tdeeKcal as number) - 2130);
        expect(err, `p${phase} d${day}`).toBeLessThanOrEqual(0.04 * 2130);
        if (r.proposalEligible) { eligible += 1; expect(err, `elig p${phase} d${day}`).toBeLessThanOrEqual(150); }
        if (day >= 84) expect(Math.abs((r.fluidCycleDays ?? 0) - 28), `p${phase} d${day}`).toBeLessThanOrEqual(2);
      }
    }
    expect(eligible).toBeGreaterThan(20);
    for (let seed = 0; seed < 5; seed += 1) {
      const runs = replayScenario(buildScenario({ label: `noisy-gap-${seed}`, seed: 300 + seed,
        tdee: () => 2130, intake: () => 2130, logged: (d) => d < 70 }), { seedKcal: 2000, bmrKcal: 1372 });
      const firstHeld = runs.findIndex((r) => r.result.status === "held"), shown = runs[firstHeld - 1].result;
      expect([firstHeld > 0, shown.status], `seed ${seed}`).toEqual([true, "estimating"]);
      for (const r of runs.slice(firstHeld, firstHeld + HELD_LOOKBACK_DAYS)) {
        expect(r.result, `${seed} ${r.date}`).toMatchObject({ status: "held", tdeeKcal: shown.tdeeKcal, proposalEligible: false });
      }
    }
    const edges = [["2026-03-07", "2026-03-08", "2026-03-09"], ["2026-03-28", "2026-03-29", "2026-03-30"],
      ["2026-10-24", "2026-10-25", "2026-10-26"], ["2026-10-31", "2026-11-01", "2026-11-02"]];
    for (const z of ["UTC", "America/New_York", "Europe/London", "Pacific/Auckland", "Pacific/Kiritimati"]) {
      withEnv({ TZ: z }, () => edges.forEach(([a, b, c]) => expect([toDayNumber(b) - toDayNumber(a),
        toDayNumber(c) - toDayNumber(b), fromDayNumber(toDayNumber(b))], `${z} ${a}`).toEqual([1, 1, b])));
    }
    const base = buildScenario({ label: "dst", seed: 55, tdee: () => 2200, intake: () => 2000 });
    const shift = toDayNumber("2026-09-15") - toDayNumber(START_DATE), mv = (d: string) => fromDayNumber(toDayNumber(d) + shift);
    const across: Scenario = { ...base, asOf: mv(base.asOf), intake: base.intake.map((d) => ({ ...d, date: mv(d.date) })),
      weighIns: base.weighIns.map((w) => ({ ...w, date: mv(w.date) })) };
    const nights = () => [40, 60, 90, 119].map((d) => {
      const end = toDayNumber(START_DATE) + shift + d;
      return estimateExpenditure({ asOf: fromDayNumber(end), seedKcal: 2100, bmrKcal: 1400,
        weighIns: across.weighIns.filter((w) => toDayNumber(w.date) < end),
        intake: across.intake.filter((i) => toDayNumber(i.date) < end) });
    });
    const utc = withEnv({ TZ: "UTC" }, nights);
    for (const z of ["America/Los_Angeles", "Europe/Berlin", "Pacific/Auckland"]) {
      expect(withEnv({ TZ: z }, nights), z).toEqual(utc);
    }
    expect(withEnv({ TZ: "UTC" }, () => utc.map((r) => r.tdeeKcal)))
      .toEqual([40, 60, 90, 119].map((d) => night(base, d, 2100, 1400).tdeeKcal));
  }, 60_000);

  const PINNED: Record<string, string> = {
    "steady state": "burn_in/provisional/2140/1880-2390/false estimating/adaptive/2120/1960-2280/false estimating/adaptive/2140/1990-2290/true estimating/adaptive/2080/1930-2230/true estimating/adaptive/2190/1990-2390/false estimating/adaptive/2130/1980-2280/true",
    "1.5 kg water swing over 3 days": "burn_in/provisional/2130/1880-2380/false estimating/adaptive/2130/1970-2290/false estimating/adaptive/2130/1980-2280/true estimating/adaptive/2100/1950-2250/true estimating/adaptive/2150/2000-2300/true estimating/adaptive/2140/1990-2290/true",
    "±0.8 kg on a 28-day cycle": "burn_in/provisional/2360/2110-2610/false estimating/adaptive/2350/1490-3210/false estimating/adaptive/2130/1690-2580/false estimating/adaptive/2130/1980-2280/false estimating/adaptive/2130/1980-2280/true estimating/adaptive/2110/1960-2260/true",
    "+250 kcal/day step": "burn_in/provisional/2140/1890-2390/false estimating/adaptive/2140/1980-2300/false estimating/adaptive/2140/1990-2290/true estimating/adaptive/2110/1960-2260/true estimating/adaptive/2350/2200-2500/true estimating/adaptive/2360/2210-2510/true",
    "+15 kcal/day/week ramp": "burn_in/provisional/2120/1870-2380/false estimating/adaptive/2120/1970-2280/false estimating/adaptive/2140/1990-2290/true estimating/adaptive/2180/1980-2370/false estimating/adaptive/2190/2040-2340/true estimating/adaptive/2190/2040-2340/true",
    "under-logging: 3 qualified days a week": "burn_in/provisional/2140/1890-2390/false estimating/adaptive/2140/1980-2300/false estimating/adaptive/2090/1940-2240/true estimating/adaptive/2130/1980-2280/true estimating/adaptive/2100/1950-2250/false held/provisional/2110/1960-2260/false",
  };
  it("is exp-3.1.0 and replays the six fixture scenarios to the recorded nights", () => {
    expect([ENGINE_VERSION, SCENARIOS.map((s) => s.label)]).toEqual(["exp-3.1.0", Object.keys(PINNED)]);
    for (const s of SCENARIOS) {
      const line = [20, 30, 42, 60, 90, 119].map((d) => {
        const r = night(s, d);
        expect(r.engineVersion).toBe(ENGINE_VERSION);
        return `${r.status}/${r.phase}/${r.tdeeKcal}/${r.tdeeLowKcal}-${r.tdeeHighKcal}/${r.proposalEligible}`;
      }).join(" ");
      expect(line, s.label).toBe(PINNED[s.label]);
    }
  }, 30_000);
});
