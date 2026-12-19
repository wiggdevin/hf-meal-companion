// Lookup coach tool entry point: validate subject -> catalog resolution (never user foods) -> grounded Gemini -> filter -> cap evidence.
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateGrounded } from "@/lib/ai/gemini-grounded";
import { lookupPayload } from "@/lib/ai/gemini-payloads";
import { LANES } from "@/lib/ai/lanes";
import { filterGroundedAnswer } from "@/lib/ai/lookup-grounding";
import type { FoodHit } from "@/lib/coach/executors";
import { validateLookupSubject, type LookupSubjectContext } from "@/lib/coach/lookup-subject";
import type { LookupToolResult } from "@/lib/coach/lookup-types";
import { capLookupEvidence } from "@/lib/policy/lookup-evidence";

export type { LookupToolResult } from "@/lib/coach/lookup-types";
type LookupPorts = { searchFoods: (userId: string, query: string, limit: number) => Promise<FoodHit[]> };

// Limit 2 skips a leading exact user-food match so the top catalog hit is still reachable.
const RESOLVE_LIMIT = 2;

export async function runLookup(
  admin: SupabaseClient,
  userId: string,
  subject: string,
  ports: LookupPorts,
  ctx: LookupSubjectContext = {},
  opts: { signal?: AbortSignal } = {},
): Promise<LookupToolResult> {
  const rejection = validateLookupSubject(subject, ctx);
  if (rejection) return { ok: false, subject, refusal: rejection };
  const hit = (await ports.searchFoods(userId, subject, RESOLVE_LIMIT))
    .find((row) => typeof row.catalogFoodRevisionId === "number");
  if (!hit) return { ok: false, subject, refusal: "unresolved" };
  try {
    const result = await generateGrounded({
      payload: lookupPayload(hit.name), userId, admin, timeoutMs: LANES.lookup.budgetMs, signal: opts.signal,
    });
    const filtered = filterGroundedAnswer(result.text, result.groundingMetadata);
    return {
      ok: true, subject, resolvedName: hit.name, foodRefId: hit.foodRefId, brand: hit.brand,
      answer: filtered.text, sources: filtered.sources, webSearchQueries: filtered.webSearchQueries,
      evidence: capLookupEvidence(),
    };
  } catch {
    return { ok: false, subject, refusal: "unavailable" };
  }
}
