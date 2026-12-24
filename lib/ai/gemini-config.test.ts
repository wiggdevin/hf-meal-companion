import { describe, expect, it } from "vitest";
import { ThinkingLevel } from "@google/genai";
import { geminiConfig } from "@/lib/ai/gemini-config";

const schema = { type: "object" } as Record<string, unknown>;

describe("geminiConfig", () => {
  it.each([
    ["gemini-3.6-flash", undefined, ThinkingLevel.MINIMAL],
    ["gemini-3.8-flash", undefined, ThinkingLevel.LOW],
    ["gemini-4-hydrogen", undefined, ThinkingLevel.LOW],
    ["gemini-4-neon", undefined, ThinkingLevel.LOW],
    ["gemini-3.8-flash", ThinkingLevel.MEDIUM, ThinkingLevel.MEDIUM],
    ["gemini-3.6-flash", ThinkingLevel.MEDIUM, ThinkingLevel.MEDIUM],
  ] as const)("sets thinkingLevel for %s (override=%s)", (model, thinkingLevel, expected) => {
    const cfg = geminiConfig({ model, jsonSchema: schema, ...(thinkingLevel ? { thinkingLevel } : {}) });
    expect(cfg.thinkingConfig).toEqual({ thinkingLevel: expected });
  });

  it("omits thinkingBudget and keeps JSON schema contract and default temperature", () => {
    const cfg = geminiConfig({ model: "gemini-3.6-flash", jsonSchema: schema });
    expect(JSON.stringify(cfg)).not.toContain("thinkingBudget");
    expect(cfg.responseMimeType).toBe("application/json");
    expect(cfg.responseSchema).toBe(schema);
    expect(cfg.temperature).toBe(0);
    expect("abortSignal" in cfg).toBe(false);
    expect("maxOutputTokens" in cfg).toBe(false);
  });

  it("passes temperature, abort signal, and maxOutputTokens when provided", () => {
    const signal = new AbortController().signal;
    const cfg = geminiConfig({ model: "gemini-3.6-flash", jsonSchema: schema, temperature: 0.3, signal, maxOutputTokens: 1200 });
    expect(cfg.temperature).toBe(0.3);
    expect(cfg.abortSignal).toBe(signal);
    expect(cfg.maxOutputTokens).toBe(1200);
  });
});
