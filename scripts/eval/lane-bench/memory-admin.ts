/** In-memory admin double for lane-bench (answers spend RPCs so reservations don't fail closed). */
export function memoryAdmin(rows: Record<string, unknown>[]) {
  const chain: Record<string, unknown> = {
    insert: async (row: Record<string, unknown>) => { rows.push(row); return { error: null }; },
    then: (resolve: (v: { data: unknown[]; error: null }) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
  };
  for (const m of ["select", "eq", "neq", "gte", "in", "order", "limit"]) chain[m] = () => chain;
  const rpc = async (name: string) => ({
    error: null,
    data: name === "ai_spend_reserve_split" ? [{ reservation_id: "bench-reservation", allowed: true }] : null,
  });
  return { from: () => chain, rpc } as never;
}
