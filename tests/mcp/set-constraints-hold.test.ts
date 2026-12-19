// W007 (audit 2026-10-10 A103): MCP `set_constraints` runs the same pace-hold recompute as PUT /api/constraints.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { parseTool, type ToolResult, type ToolSchema } from "./_helpers";

const { putProfile, recomputeAfterHoldChange } = vi.hoisted(() => ({
  putProfile: vi.fn(),
  recomputeAfterHoldChange: vi.fn(async () => undefined),
}));
vi.mock("@/lib/server/constraints", () => ({ getProfile: vi.fn(), putProfile }));
vi.mock("@/lib/server/target-recompute", () => ({ recomputeAfterHoldChange }));
import { registerCoachTools } from "@/lib/mcp/coach-tools";

function setConstraints() {
  let [call, schema] = [null as unknown as (args: never) => Promise<ToolResult>, null as unknown as ToolSchema];
  const admin = { tag: "admin" };
  registerCoachTools({ registerTool: (name, cfg, handler) => {
    if (name === "set_constraints") { call = handler; schema = cfg.inputSchema; }
  } }, { userId: "u1", admin: admin as never });
  return { call, schema, admin };
}

beforeEach(() => { putProfile.mockReset(); recomputeAfterHoldChange.mockClear(); });

describe("MCP set_constraints", () => {
  it("recomputes only when conditions are saved, not on conflict or untouched conditions", async () => {
    const { call, admin } = setConstraints();
    putProfile.mockResolvedValue({ status: "ok", profile: {}, rev: 2 });
    await call({ baseRev: 1, conditions: ["Pregnant"] } as never);
    expect(recomputeAfterHoldChange).toHaveBeenCalledWith(admin, "u1", "mcp set_constraints");

    recomputeAfterHoldChange.mockClear();
    putProfile.mockResolvedValue({ status: "conflict", current_rev: 3 });
    await call({ baseRev: 1, conditions: ["Pregnant"] } as never);
    putProfile.mockResolvedValue({ status: "ok", profile: {}, rev: 2 });
    await call({ baseRev: 1, avoidAllergens: ["peanut"] } as never);
    expect(recomputeAfterHoldChange).not.toHaveBeenCalled();
  });

  it("JG-008: refuses unknown keys, wraps HttpError, and redacts unexpected errors without writing", async () => {
    const { call, schema } = setConstraints();
    const bad = { baseRev: 1, avoidAllergens: ["peanut"], extraField: true };
    expect(() => schema.parse(bad)).toThrow();
    const invalid = await call(bad as never);
    expect(invalid.isError).toBe(true);
    expect(parseTool(invalid)).toEqual({ error: "invalid_arguments" });
    expect(putProfile).not.toHaveBeenCalled();

    putProfile.mockRejectedValueOnce(new HttpError(409, "rule_review_required", "Review your existing food rules."));
    const domain = await call({ baseRev: 1, avoidAllergens: [] } as never);
    expect(domain.isError).toBe(true);
    expect(parseTool(domain)).toEqual({ error: "rule_review_required", message: "Review your existing food rules." });

    putProfile.mockRejectedValueOnce(new Error("secret postgres connection string"));
    const unexpected = await call({ baseRev: 1, avoidAllergens: ["peanut"] } as never);
    expect(unexpected.isError).toBe(true);
    expect(parseTool(unexpected)).toEqual({ error: "unavailable" });
    expect(unexpected.content[0].text).not.toContain("secret postgres");
    expect(recomputeAfterHoldChange).not.toHaveBeenCalled();
  });
});
