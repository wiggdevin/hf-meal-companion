// W007 (audit 2026-10-10 A103): MCP `set_constraints` runs the same pace-hold target recompute
// as PUT /api/constraints, so a condition saved by an agent holds the pace at once.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";

const putProfile = vi.fn();
const recomputeAfterHoldChange = vi.fn(async () => undefined);
vi.mock("@/lib/server/constraints", () => ({ getProfile: vi.fn(), putProfile }));
vi.mock("@/lib/server/target-recompute", () => ({ recomputeAfterHoldChange }));

const { registerCoachTools } = await import("@/lib/mcp/coach-tools");

type ToolResult = { isError?: boolean; content: { type: string; text: string }[] };

function setConstraints() {
  const tools = new Map<string, (args: never) => Promise<ToolResult>>();
  const schemas = new Map<string, { parse: (v: unknown) => unknown }>();
  const admin = { tag: "admin" };
  registerCoachTools({
    registerTool: (name, config, handler) => {
      tools.set(name, handler);
      schemas.set(name, config.inputSchema);
    },
  }, { userId: "u1", admin: admin as never });
  return { call: tools.get("set_constraints")!, schema: schemas.get("set_constraints")!, admin };
}

beforeEach(() => { putProfile.mockReset(); recomputeAfterHoldChange.mockClear(); });

describe("MCP set_constraints", () => {
  it("recomputes the target after a saved conditions change", async () => {
    putProfile.mockResolvedValue({ status: "ok", profile: {}, rev: 2 });
    const { call, admin } = setConstraints();
    await call({ baseRev: 1, conditions: ["Pregnant"] } as never);
    expect(recomputeAfterHoldChange).toHaveBeenCalledWith(admin, "u1", "mcp set_constraints");
  });

  it("does not recompute after a conflict or when conditions are untouched", async () => {
    putProfile.mockResolvedValue({ status: "conflict", current_rev: 3 });
    const { call } = setConstraints();
    await call({ baseRev: 1, conditions: ["Pregnant"] } as never);
    putProfile.mockResolvedValue({ status: "ok", profile: {}, rev: 2 });
    await call({ baseRev: 1, avoidAllergens: ["peanut"] } as never);
    expect(recomputeAfterHoldChange).not.toHaveBeenCalled();
  });

  it("JG-008: refuses unknown keys without mutating constraints or recomputing", async () => {
    const { call, schema } = setConstraints();
    const bad = { baseRev: 1, avoidAllergens: ["peanut"], extraField: true };
    expect(() => schema.parse(bad)).toThrow();
    const res = await call(bad as never);
    expect(res.isError).toBe(true);
    expect(JSON.parse(res.content[0].text)).toEqual({ error: "invalid_arguments" });
    expect(putProfile).not.toHaveBeenCalled();
    expect(recomputeAfterHoldChange).not.toHaveBeenCalled();
  });

  it("JG-008: returns structured isError for HttpError and redacts unexpected errors", async () => {
    const { call } = setConstraints();
    putProfile.mockRejectedValueOnce(new HttpError(409, "rule_review_required", "Review your existing food rules."));
    const domain = await call({ baseRev: 1, avoidAllergens: [] } as never);
    expect(domain.isError).toBe(true);
    expect(JSON.parse(domain.content[0].text)).toEqual({
      error: "rule_review_required",
      message: "Review your existing food rules.",
    });

    putProfile.mockRejectedValueOnce(new Error("secret postgres connection string"));
    const unexpected = await call({ baseRev: 1, avoidAllergens: ["peanut"] } as never);
    expect(unexpected.isError).toBe(true);
    expect(JSON.parse(unexpected.content[0].text)).toEqual({ error: "unavailable" });
    expect(unexpected.content[0].text).not.toContain("secret postgres");
    expect(recomputeAfterHoldChange).not.toHaveBeenCalled();
  });
});
