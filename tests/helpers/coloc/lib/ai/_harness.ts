import { vi } from "vitest";
import { z } from "zod";
import { withSpendRpc } from "@/tests/ai/spend-admin";
import { capturePayload, coachTurnPayload } from "@/lib/ai/gemini-payloads";
import type { Media } from "@/lib/ai/payloads";

export type AiCallRow = Record<string, unknown>;
export type CircuitRow = { provider: string; model_id?: string; status: string; created_at: string };
export const itemSchema = z.object({ items: z.array(z.object({ name: z.string(), grams: z.number() })) });
export const noSleep = async (): Promise<void> => {};
export const hang = () => new Promise<never>(() => {});
export const okResult = (body: unknown, inputTokens = 5, outputTokens = 8) =>
  async () => ({ text: JSON.stringify(body), inputTokens, outputTokens });

export function makePayload(purpose: "textToItems" | "photoToItems" | "coach", parts: { text: string }[], media?: Media) {
  if (purpose === "coach") return coachTurnPayload(parts.map((p) => p.text));
  const text = parts.map((p) => p.text).join("\n");
  return capturePayload(purpose, { ...(text ? { text } : {}), localDate: "2026-09-23" }, media);
}

/** Stateful fake `ai_calls` admin supporting spend-cap RPCs and circuit-breaker reads. */
export function fakeAdmin(opts: { spend?: number[]; rows?: CircuitRow[]; settled?: number[] } = {}) {
  const { spend = [], rows = [], settled } = opts;
  const calls: AiCallRow[] = [];
  const base = {
    from: (table: string) => ({
      insert: async (row: AiCallRow) => { if (table === "ai_calls") calls.push(row); return { error: null }; },
      select: (cols?: string) => {
        if (cols === "cost_estimate") {
          const sum = { eq: () => sum, neq: () => sum, gte: async () => ({
            data: spend.length ? spend.map((cost_estimate) => ({ cost_estimate }))
              : calls.map((c) => ({ cost_estimate: c.cost_estimate, created_at: new Date().toISOString() })),
            error: null,
          }) };
          return sum;
        }
        const f: { provider?: string; model?: string; statusNeq?: string; statusIn?: string[]; gte?: string } = {};
        const chain = {
          eq: (col: string, val: string) => {
            if (col === "provider") f.provider = val;
            if (col === "model_id") f.model = val;
            return chain;
          },
          neq: (col: string, val: string) => { if (col === "status") f.statusNeq = val; return chain; },
          in: (col: string, vals: string[]) => { if (col === "status") f.statusIn = vals; return chain; },
          gte: async (col: string, val: string) => {
            if (col === "created_at") f.gte = val;
            const src = rows.length ? rows : calls.map((c) => ({
              provider: String(c.provider), model_id: c.model_id as string | undefined,
              status: String(c.status), created_at: new Date().toISOString(),
            }));
            const data = src.filter((r) =>
              (!f.provider || r.provider === f.provider) && (!f.model || r.model_id === f.model) &&
              (!f.statusNeq || r.status !== f.statusNeq) && (!f.statusIn || f.statusIn.includes(r.status)) &&
              (!f.gte || r.created_at >= f.gte));
            return { data, error: null };
          },
        };
        return chain;
      },
    }),
  };
  return { client: withSpendRpc(base, settled ?? spend), calls };
}

export function memoryAdmin() {
  const c: Record<string, unknown> = {};
  const self = () => c;
  Object.assign(c, { select: self, eq: self, neq: self, gte: self, insert: self,
    then: (r: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(r) });
  return withSpendRpc({ from: () => c }) as never;
}

export const mockRpcSpy = (client: unknown) =>
  vi.spyOn(client as { rpc: (fn: string, args: Record<string, unknown>) => unknown }, "rpc");
