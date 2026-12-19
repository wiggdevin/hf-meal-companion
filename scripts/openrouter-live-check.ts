/** Manual live OpenRouter structured-call probe (requires OPENROUTER_API_KEY and OPENROUTER_ATTESTED=1). */
import { loadEnvFile } from "node:process";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { OPENROUTER_PINS } from "@/lib/ai/lanes";
import { generateOpenRouter } from "@/lib/ai/openrouter";
import { coachOpenRouterPayload } from "@/lib/ai/openrouter-payloads";

loadEnvFile(".env.local");
type ApiModel = { id: string; supported_parameters?: string[] };

async function pickModel(key: string): Promise<string> {
  const res = await fetch("https://openrouter.ai/api/v1/models", { headers: { authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`GET /v1/models: HTTP ${res.status}`);
  const { data } = (await res.json()) as { data: ApiModel[] };
  const ok = data.filter((m) => (m.supported_parameters ?? []).some((p) => p === "structured_outputs" || p === "response_format"));
  const picked = ok.find((m) => m.id === OPENROUTER_PINS.coach) ?? ok[0];
  if (!picked) throw new Error("no structured-output-capable model found in the OpenRouter catalog");
  return picked.id;
}

function fakeAdmin(): { admin: SupabaseClient; rows: Record<string, unknown>[] } {
  const rows: Record<string, unknown>[] = [];
  const chain: Record<string, unknown> = {
    gte: async () => ({ data: [], error: null }),
    insert: async (row: Record<string, unknown>) => { rows.push(row); return { error: null }; },
  };
  for (const m of ["select", "eq", "neq", "in"]) chain[m] = () => chain;
  return { admin: { from: () => chain } as unknown as SupabaseClient, rows };
}

async function main(): Promise<void> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("OPENROUTER_API_KEY is not set.");
  if (process.env.OPENROUTER_ATTESTED !== "1") {
    throw new Error('OPENROUTER_ATTESTED=1 is required before a call carries any content (docs/ai-data-handling.md "OpenRouter").');
  }
  const modelId = process.argv[2] ?? await pickModel(key);
  const { admin, rows } = fakeAdmin(), started = Date.now();
  const payload = coachOpenRouterPayload(["Reply by setting answer to the single word: pong"]);
  const result = await generateOpenRouter({
    payload, userId: "openrouter-live-check", admin, modelId, schema: z.object({ answer: z.string().min(1) }),
  });
  console.log(`model: ${modelId}\nelapsed: ${Date.now() - started} ms\nreply: ${JSON.stringify(result)}`);
  console.log(`would-be ai_calls row: ${JSON.stringify(rows[0] ?? null)}`);
}

main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
