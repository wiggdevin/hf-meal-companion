export type Row = Record<string, unknown> | null;
export const ROW = {
  user_id: "u1", rev: 3, conditions: ["ulcerative colitis"], notes: null,
  avoid_allergens: ["gluten", "dairy", "apple"], avoid_food_ref_ids: [],
  banned_categories: ["simple_sugars"], custom_rules: [],
};
export function fakeClient(row: Row, applied: { rows: Row[] } = { rows: [] }) {
  return { from: () => {
    const done = { eq: () => done, select: () => done, maybeSingle: async () => ({
      data: row === null ? (applied.rows.at(-1) ?? null) : { ...row, ...(applied.rows.at(-1) ?? {}) }, error: null,
    }) };
    const chain = {
      select: () => chain, eq: () => chain, is: () => chain, maybeSingle: async () => ({ data: row, error: null }),
      update: (next: Record<string, unknown>) => { applied.rows.push(next); return { eq: () => done, select: () => done }; },
      insert: (next: Record<string, unknown>) => { applied.rows.push(next); return done; },
    };
    return chain;
  } } as never;
}
