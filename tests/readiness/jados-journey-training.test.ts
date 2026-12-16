/** The pure parts of journey A5: what it reads from Body, and the watch payload it sends. */
import { describe, expect, it } from "vitest";
import { healthIngestBodySchema } from "@/lib/health/contract";
import { TOKEN_SCOPES } from "@/lib/mcp/scopes";
import { registerTools } from "@/lib/mcp/registry";
import { missingIntents } from "../../scripts/readiness/jados-journey.agent.mjs";
import { TRAINING_INTENTS, watchPayload, weekFigures } from "../../scripts/readiness/jados-journey.training.mjs";

describe("journey A5 helpers", () => {
  it("reads the counted week, and keeps an unknown energy unknown", () => {
    expect(weekFigures("Exercise\n1 session · 45 min · 1,320 kcal")).toEqual({ sessions: 1, minutes: 45, kcal: 1320 });
    expect(weekFigures("2 sessions ·\n45 min · — kcal")).toEqual({ sessions: 2, minutes: 45, kcal: null });
    expect(weekFigures("No sessions yet")).toBeNull();
  });
  it("sends a payload the import route accepts", () => {
    const body = watchPayload({ vendorId: "v1", start: "2026-12-12T18:00:00.000Z", end: "2026-12-12T18:45:00.000Z", kcal: 320 });
    expect(healthIngestBodySchema.safeParse(body).success).toBe(true);
  });
  it("calls the workout and read-only session tools by their registered names; write session tools remain deferred (JG-026)", () => {
    const names: string[] = [];
    registerTools({ registerTool: (name: string) => { names.push(name); } } as never,
      { admin: {}, userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", scopes: [...TOKEN_SCOPES] } as never);
    expect(names).toContain("log_workout");
    expect(names).toContain("list_training_sessions");
    expect(missingIntents(names, TRAINING_INTENTS)).toEqual([
      "start a training session",
      "record or correct a set",
      "pause, resume or finish a session",
    ]);
  });
});
