import { beforeEach, describe, expect, it, vi } from "vitest";
import { A, eatsEvidence } from "@/tests/helpers/world-fixtures";
import { V3_NEUTRAL, V3_NOW, worldDbV3 } from "./_taste_helpers";
vi.mock("server-only", () => ({}));
const ev = vi.hoisted(() => ({ answer: null as unknown }));
vi.mock("@/lib/coach/suggest-policy", async (o) => ({
  ...(await o<typeof import("@/lib/coach/suggest-policy")>()), loadSuggestionEvidence: async () => ev.answer }));
const { accountTasteValues, mealSnapshotV3 } = await import("@/lib/server/meal-snapshot-v3");
const norm = (k: string) => k.trim().toLowerCase().replace(/\s+/g, " ");
beforeEach(() => { ev.answer = eatsEvidence(); vi.stubEnv("OPEN_WORLD_ENABLED", "1"); vi.stubEnv("OPEN_WORLD_USER_IDS", "*"); });
describe("account taste values (1b R3)", () => {
  it("is undefined for a closed world", async () => {
    expect(await accountTasteValues(worldDbV3({ world: "closed" }), A, V3_NOW, { prior: V3_NEUTRAL })).toBeUndefined(); });
  it("is undefined, never a throw, when a read fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fail = () => { throw new Error("prior table down"); };
    expect(await accountTasteValues(worldDbV3({ world: "open" }), A, V3_NOW, { prior: fail })).toBeUndefined();
    expect(warn).toHaveBeenCalledWith("account taste values unavailable", { error: "prior table down" }); warn.mockRestore(); });
  it("is undefined on taste-history failure while snapshot keeps neutral fallback", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const taste = async () => { throw new Error("history down"); };
    expect(await accountTasteValues(worldDbV3({ world: "open" }), A, V3_NOW, { prior: V3_NEUTRAL, taste })).toBeUndefined();
    expect(await mealSnapshotV3(worldDbV3({ world: "open" }), A, V3_NOW, { prior: V3_NEUTRAL, taste })).toHaveProperty("foods");
    err.mockRestore(); });
  it("maps food name keys to snapshot z values in an open world", async () => {
    const t = (await accountTasteValues(worldDbV3({ world: "open" }), A, V3_NOW, { prior: V3_NEUTRAL }))!;
    expect(Object.keys(t.values).length).toBeGreaterThan(0);
    for (const k of Object.keys(t.values)) { expect(k).toBe(norm(k)); expect(k.startsWith("universe:")).toBe(false); }
    const s = await mealSnapshotV3(worldDbV3({ world: "open" }), A, V3_NOW, { prior: V3_NEUTRAL }) as {
      foods: Record<string, { z: { base: number } }> };
    expect(t.values["chicken breast, roasted"]?.base).toBe(s.foods.chicken.z.base);
    for (const k of Object.values(t.alias)) expect(k).toBe(norm(k));
    expect(Object.keys(t.alias).some((id) => !id.includes(" "))).toBe(true); }); });
