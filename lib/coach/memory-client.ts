/** Online-only client of the coach's memory (GET/POST /api/coach/memory). */
import { FACT_PROBLEMS, FACT_TOPICS, MEMORY_STATUSES, type CoachFact, type CoachMemory, type FactProblem, type MemoryChange, type MemoryPattern, type MemoryStatus } from "@/lib/coach/memory-types";
import { accountFetch, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";

const ENDPOINT = "/api/coach/memory", BASES: readonly unknown[] = ["said", "typed", "pattern"];
export type MemoryRead = { state: "read"; memory: CoachMemory; patterns: MemoryPattern[] } | { state: "offline" | "unavailable" | "failed" };
export type MemoryChanged = { state: "done"; status: MemoryStatus; memory: CoachMemory } | { state: "refused"; why: FactProblem } | { state: "offline" | "failed" | "off" };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isFact = (v: unknown): v is CoachFact => isObj(v) && typeof v.id === "string" && typeof v.text === "string" && v.text !== "" && typeof v.learnedAt === "string"
  && Number.isInteger(v.rev) && BASES.includes(v.basis) && (FACT_TOPICS as readonly unknown[]).includes(v.topic);
const isPattern = (v: unknown): v is MemoryPattern => isObj(v) && [v.key, v.text, v.seen].every((s) => typeof s === "string" && s !== "");
function memoryIn(body: unknown): CoachMemory | null {
  const m = isObj(body) ? body.memory : null;
  return isObj(m) && typeof m.learning === "boolean" && Array.isArray(m.facts) && m.facts.every(isFact) ? { learning: m.learning, facts: m.facts } : null;
}

export async function readCoachMemory(h: AccountHandle): Promise<MemoryRead> {
  if (navigator.onLine === false) return { state: "offline" };
  try {
    const res = await accountFetch(h, ENDPOINT, { cache: "no-store" }, { budget: "prefs" });
    const body = res.ok || res.status === 503 ? await accountJson<unknown>(h, res) : null, memory = res.ok ? memoryIn(body) : null;
    // Only the server that has no storage for it says so. A busy one can be asked again.
    if (res.status === 503 && isObj(body) && body.error === "unavailable") return { state: "unavailable" };
    return memory ? { state: "read", memory, patterns: isObj(body) && Array.isArray(body.patterns) ? body.patterns.filter(isPattern) : [] } : { state: "failed" };
  } catch (e) { rethrowAccountChanged(e); return { state: "failed" }; }
}

export async function changeCoachMemory(h: AccountHandle, change: MemoryChange): Promise<MemoryChanged> {
  if (navigator.onLine === false) return { state: "offline" };
  try {
    const res = await accountFetch(h, ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(change) }, { budget: "commit" });
    const body = res.ok || res.status === 422 || res.status === 409 ? await accountJson<unknown>(h, res) : null, why = isObj(body) ? FACT_PROBLEMS.find((p) => body.error === `fact_${p}`) : undefined;
    if (why) return { state: "refused", why };
    if (isObj(body) && body.error === "memory_off") return { state: "off" };
    const memory = memoryIn(body), status = isObj(body) ? MEMORY_STATUSES.find((s) => s === body.status) : undefined;
    return memory && status ? { state: "done", status, memory } : { state: "failed" };
  } catch (e) { rethrowAccountChanged(e); return { state: "failed" }; }
}
