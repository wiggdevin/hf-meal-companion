import { GoogleGenAI } from "@google/genai";
import { geminiConfig } from "@/lib/ai/gemini-config";
import { toGeminiSchema } from "@/lib/ai/json-schema";
import { GEMINI_COACH } from "@/lib/ai/models";
import { COACH_TEMPERATURE, TURN_LIMITS, turnStepProviderSchema } from "@/lib/coach/turn";

type Node = Record<string, unknown>;
const schemaMetrics = (schema: Node) => { let properties = 0, maxDepth = 0;
  const walk = (n: unknown, d: number): void => {
    maxDepth = Math.max(maxDepth, d); if (Array.isArray(n)) return void n.forEach((c) => walk(c, d + 1));
    if (typeof n !== "object" || !n) return;
    const r = n as Node; if (typeof r.properties === "object" && r.properties) properties += Object.keys(r.properties).length;
    Object.values(r).forEach((v) => walk(v, d + 1)); };
  walk(schema, 0); return { bytes: Buffer.byteLength(JSON.stringify(schema)), properties, maxDepth }; };
const fullErr = (e: unknown, key: string) => (e instanceof Error
  ? JSON.stringify(Object.fromEntries(Object.getOwnPropertyNames(e).map((n) => [n, (e as unknown as Node)[n]])), null, 2)
  : String(e)).replaceAll(key, "[redacted]");
(async () => { const key = process.env.GEMINI_API_KEY; if (!key) throw new Error("GEMINI_API_KEY is not set");
  const schema = toGeminiSchema(turnStepProviderSchema, { describeLimits: true }); console.log(JSON.stringify(schemaMetrics(schema)));
  try { const res = await new GoogleGenAI({ apiKey: key }).models.generateContent({
      model: GEMINI_COACH, contents: [{ role: "user", parts: [{ text: "reply with kind final and text ok" }] }],
      config: geminiConfig({ model: GEMINI_COACH, jsonSchema: schema,
        temperature: COACH_TEMPERATURE, maxOutputTokens: TURN_LIMITS.maxOutputTokens }) });
    console.log(`status=200 text=${JSON.stringify(res.text ?? "")}`);
  } catch (e) { console.error("status=error\n" + fullErr(e, key)); process.exitCode = 1; }
})().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
