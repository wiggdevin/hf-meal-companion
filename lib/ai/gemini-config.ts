/** Gemini generateContent config with minimal/low thinkingLevel (thinkingBudget is deprecated). */
import { ThinkingLevel } from "@google/genai";
import { REJECTS_MINIMAL_THINKING } from "@/lib/ai/lanes";

export type GeminiConfigArgs = {
  model: string; jsonSchema: unknown; temperature?: number;
  maxOutputTokens?: number; signal?: AbortSignal; thinkingLevel?: ThinkingLevel;
};

export function geminiConfig(args: GeminiConfigArgs): Record<string, unknown> {
  return {
    temperature: args.temperature ?? 0,
    responseMimeType: "application/json",
    responseSchema: args.jsonSchema as Record<string, unknown>,
    thinkingConfig: {
      thinkingLevel: args.thinkingLevel ?? (REJECTS_MINIMAL_THINKING.has(args.model) ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL),
    },
    ...(args.signal === undefined ? {} : { abortSignal: args.signal }),
    ...(args.maxOutputTokens === undefined ? {} : { maxOutputTokens: args.maxOutputTokens }),
  };
}
