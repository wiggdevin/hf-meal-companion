/** The pure parts of journey A7: the payload it sends and what it reads from Body. */
import { describe, expect, it } from "vitest";
import { healthIngestBodySchema } from "@/lib/health/contract";
import { TOKEN_SCOPES } from "@/lib/mcp/scopes";
import { registerTools } from "@/lib/mcp/registry";
import { missingIntents } from "../../scripts/readiness/jados-journey.agent.mjs";
import { bodyFigures, HEALTH_INTENTS, healthPayload, zoneDay } from "../../scripts/readiness/jados-journey.health.mjs";

// 23:30 in Denver on 12 December; 13 December in UTC.
const NOW = new Date("2026-12-13T06:30:00.000Z");

describe("journey A7 helpers", () => {
  it("counts days in the fixture zone, not in UTC", () => {
    expect([zoneDay(0, NOW), zoneDay(-1, NOW), zoneDay(-6, NOW)]).toEqual(["2026-12-12", "2026-12-11", "2026-12-06"]);
  });
  it("sends a payload the import route accepts, with one old night and no heart figures", () => {
    const body = healthPayload(NOW);
    expect(healthIngestBodySchema.safeParse(body).success).toBe(true);
    expect(body.samples.map((s) => s.type)).toEqual(["step_count", "sleep_asleep"]);
    // 23:00 in Denver on 9 December: the night began three days before NOW's date.
    expect(body.samples[1].start_time).toBe("2026-12-10T06:00:00.000Z");
  });
  it("reads figures, unknowns and the night's label from Body", () => {
    const text = "STEPS\n6,241 steps Sleep & recovery No read yet Last night · Apple Health Asleep 6 h 12 m Readiness — HRV — Resting heart rate — Sleep shapes how the day is read.";
    expect(bodyFigures(text)).toEqual({ sleep: "6 h 12 m", hrv: "—", restingHeartRate: "—", saysLastNight: true, source: "Apple Health", steps: "6,241" });
    expect(bodyFigures("Nothing here yet")).toEqual({ sleep: null, hrv: null, restingHeartRate: null, saysLastNight: false, source: null, steps: null });
  });
  it("calls the body tools by their registered names, and no source tool exists yet", () => {
    const names: string[] = [];
    registerTools({ registerTool: (name: string) => { names.push(name); } } as never,
      { admin: {}, userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", scopes: [...TOKEN_SCOPES] } as never);
    expect(names).toEqual(expect.arrayContaining(["get_body_data", "get_sleep", "get_dynamic_nutrition"]));
    expect(missingIntents(names, HEALTH_INTENTS)).toEqual(Object.keys(HEALTH_INTENTS));
  });
});
