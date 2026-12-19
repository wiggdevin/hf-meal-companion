/** Shared fakes for role-advice tests (Foods add path and capture draft). */
import { vi } from "vitest";
import { MEAL_COMPONENT_ROLES } from "@/lib/coach/role-advice";
export type Row = Record<string, unknown>;
export function fakeClient(tables: Record<string, Row[]>, opts: { failTable?: string } = {}) {
  const writes: string[] = [];
  const from = (table: string) => {
    const filters: [string, (value: unknown) => boolean][] = [];
    const result = () => (opts.failTable === table ? { data: null, error: { message: "boom" } }
      : { data: (tables[table] ?? []).filter((r) => filters.every(([k, ok]) => ok(r[k]))), error: null });
    const write = () => { writes.push(table); return q; };
    const q: Record<string, unknown> = {
      select: () => q, upsert: write, update: write, insert: write,
      eq: (k: string, v: unknown) => { filters.push([k, (x) => x === v]); return q; },
      in: (k: string, vs: unknown[]) => { filters.push([k, (x) => vs.includes(x)]); return q; },
      then: (ok: (v: unknown) => unknown) => Promise.resolve(result()).then(ok),
    };
    return q;
  };
  const rpc = vi.fn(async (name: string) => { writes.push(`rpc:${name}`); return { data: null, error: null }; });
  return { client: { from, rpc } as never, writes, rpc };
}
export const choiceAnswer = (choice: keyof typeof MEAL_COMPONENT_ROLES) => ({
  meal_component_role: {
    type: "choice" as const, choice, confidence: 0.9,
    probabilities: Object.fromEntries(Object.keys(MEAL_COMPONENT_ROLES).map((k) => [k, k === choice ? 1 : 0])),
  },
});
