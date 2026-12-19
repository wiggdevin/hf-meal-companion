// Phase 0 AI canary: probes every distinct pinned Gemini model (read-only; no fs imports).
import { GoogleGenAI } from "@google/genai";
import { assertPinnedSdk, installedGenai, MODELS } from "@/lib/ai/adapter";
import { runCli } from "./_root-a-cli";

const CONSOLE_URL = "https://aistudio.google.com/apikey";
export const QUOTA_UNATTRIBUTED = "quota exceeded — unpaid OR rate-capped; re-run in a minute";
export const billingVerdict = (d: string): string =>
  /free[_ ]?tier|FreeTier|billing.*not.*enabled/i.test(d) ? "UNPAID — free-tier quota reported"
    : /exceeded your current quota|RESOURCE_EXHAUSTED|rate.?limit/i.test(d) ? QUOTA_UNATTRIBUTED : "unknown — call failed";
type Probe = { ok: boolean; latencyMs: number; detail: string };
type ModelResult = { model: string; probe: Probe; billing: string };
type CanaryAI = { models: { generateContent: (req: Record<string, unknown>) => Promise<{ text?: string | null }> } };
async function geminiProbe(model: string): Promise<{ probe: Probe; billing: string }> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return { probe: { ok: false, latencyMs: 0, detail: "GEMINI_API_KEY is not set" }, billing: "unknown — no key" };
  const started = Date.now();
  try {
    const res = await (new GoogleGenAI({ apiKey: key }) as unknown as CanaryAI).models.generateContent({
      model, contents: [{ role: "user", parts: [{ text: 'Return {"ok":true} and nothing else.' }] }],
      config: { temperature: 0, responseMimeType: "application/json",
        responseSchema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] } } });
    return { probe: { ok: true, latencyMs: Date.now() - started, detail: res.text ?? "" }, billing: "paid (no free-tier quota signal)" };
  } catch (e) {
    const detail = e instanceof Error ? e.message : JSON.stringify(e);
    return { probe: { ok: false, latencyMs: Date.now() - started, detail }, billing: billingVerdict(detail) };
  }
}
export async function canary(
  probeModel: (model: string) => Promise<{ probe: Probe; billing: string }> = geminiProbe,
): Promise<{ results: ModelResult[]; exitCode: 0 | 1 }> {
  assertPinnedSdk();
  console.log(`@google/genai ${installedGenai().version}`);
  const results: ModelResult[] = [];
  let exitCode: 0 | 1 = 0;
  for (const model of new Set(Object.values(MODELS))) {
    const { probe, billing } = await probeModel(model);
    results.push({ model, probe, billing });
    console.log(`gemini ${model}: ok=${probe.ok} ${probe.latencyMs}ms\n`
      + `gemini ${model} billing: ${billing}  (confirm at ${CONSOLE_URL})`);
    if (billing.startsWith("UNPAID")) {
      console.error(`the Gemini key resolves to an unpaid project for ${model}. refusing.`); exitCode = 1;
    } else if (!probe.ok) { console.error(`the Gemini structural call failed for ${model}: ${probe.detail}`); exitCode = 1; }
  }
  console.log("docs/ai-data-handling.md is not written by this canary; update it by hand.");
  return { results, exitCode };
}
runCli(import.meta.url, async () => (await canary()).exitCode);
