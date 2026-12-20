import { expect } from "vitest";

type RpcRes = Promise<{ data: unknown; error: unknown }>;
type Row = Record<string, unknown>;
type Ledger = (userId: string) => number[];
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const noFailures = () => {
  const c = { eq: () => c, neq: () => c, gte: async () => ({ data: [], error: null }) };
  return c;
};
function reservations(spendFor: Ledger, onReserve?: (userId: string) => void) {
  const held = new Map<string, { userId: string; amount: number }>();
  const total = () => sum([...held.values()].map((h) => h.amount));
  return async (fn: string, args: Row) => {
    if (fn === "ai_spend_reserve_split") {
      const userId = String(args.p_user_id);
      onReserve?.(userId);
      const amount = Number(args.p_amount_usd);
      const mine = sum(spendFor(userId)) + sum([...held.values()].filter((h) => h.userId === userId).map((h) => h.amount));
      const row = (id: string | null, allowed: boolean, reason: string | null, u: number) =>
        ({ data: [{ reservation_id: id, allowed, reason, user_committed_usd: u, global_committed_usd: total() }], error: null });
      if (Number(args.p_user_cap_usd) <= 0 || mine + amount > Number(args.p_user_cap_usd)) return row(null, false, "user_cap", mine);
      if (total() + amount > Number(args.p_global_cap_usd)) return row(null, false, "global_cap", mine);
      const id = crypto.randomUUID();
      held.set(id, { userId, amount });
      return row(id, true, null, mine + amount);
    }
    if (fn === "ai_spend_settle") {
      const hold = held.get(String(args.p_reservation_id));
      if (!hold) return { data: false, error: null };
      held.delete(String(args.p_reservation_id));
      spendFor(hold.userId).push(Number(args.p_actual_usd));
      return { data: true, error: null };
    }
    // ~1 in 50 settles sweeps (lib/ai/spend.ts SWEEP_CHANCE).
    if (fn === "ai_spend_sweep") return { data: 0, error: null };
    throw new Error(`unexpected rpc ${fn}`);
  };
}
function makeAdmin(spendFor: Ledger, inserted: Row[], onReserve?: (u: string) => void, onEq?: (col: string, u: string) => void) {
  let selected = "";
  return {
    rpc: reservations(spendFor, onReserve),
    from: (table: string) => {
      expect(table).toBe("ai_calls");
      return {
        insert: async (row: Row) => { inserted.push(row); return { error: null }; },
        select: (cols: string) => {
          if (cols !== "cost_estimate") return noFailures();
          const c = {
            eq: (col: string, u: string) => { onEq?.(col, u); selected = u; return c; },
            gte: async () => ({ data: spendFor(selected).map((cost_estimate) => ({ cost_estimate })), error: null }),
          };
          return c;
        },
      };
    },
  };
}
export function spendAdmin(spend: number[], inserted: Record<string, unknown>[] = []) { return makeAdmin(() => spend, inserted); }
export function spendAdminByUser(spendByUser: Record<string, number[]>, queriedUsers: string[]) {
  return makeAdmin((u) => (spendByUser[u] ??= []), [], (u) => queriedUsers.push(u),
    (col, u) => { expect(col).toBe("user_id"); queriedUsers.push(u); });
}
export function withSpendRpc<T extends object>(admin: T, spend: number[] = []): T & {
  rpc: (fn: string, args: Record<string, unknown>) => RpcRes;
} {
  const own = (admin as { rpc?: (fn: string, args: Record<string, unknown>) => unknown }).rpc;
  const reserve = reservations(() => spend);
  return Object.assign(admin, {
    rpc: async (fn: string, args: Record<string, unknown>) => fn.startsWith("ai_spend_") ? reserve(fn, args)
      : own ? own.call(admin, fn, args) as RpcRes : { data: null, error: { message: `unexpected rpc ${fn}` } },
  });
}
