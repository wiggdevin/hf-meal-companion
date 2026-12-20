import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { allergenTagsByRevision } from "@/lib/server/catalog";

type Row = { food_revision_id: number; allergen_tags: string[]; seq: number; raw_text: string | null; name: string };
const dense = (revId: number, len: number, lastTag: string): Row[] => Array.from({ length: len }, (_, n) => ({
  food_revision_id: revId, allergen_tags: n === len - 1 ? [lastTag] : [], seq: n + 1, raw_text: null,
  name: n === len - 1 ? `${lastTag} flour` : `Ingredient ${n}`,
}));
function stubIngredients(rows: Row[], cap = 1000) {
  const from = vi.fn(() => {
    let limit: number | null = null;
    let after: { revisionId: number; seq: number } | null = null;
    let ids: number[] = [];
    const run = () => ({
      data: rows.filter((r) => ids.includes(r.food_revision_id))
        .filter((r) => !after || r.food_revision_id > after.revisionId
          || (r.food_revision_id === after.revisionId && r.seq > after.seq))
        .sort((a, b) => a.food_revision_id - b.food_revision_id || a.seq - b.seq)
        .slice(0, Math.min(limit ?? cap, cap)),
      error: null,
    });
    const q = {
      select: () => q, order: () => q,
      in: (_c: string, v: number[]) => (ids = v, q),
      limit: (n: number) => (limit = n, q),
      or: (f: string) => {
        const m = /^food_revision_id\.gt\.(\d+),and\(food_revision_id\.eq\.(\d+),seq\.gt\.(\d+)\)$/.exec(f);
        if (!m) throw new Error(`unsupported or() continuation: ${f}`);
        return (after = { revisionId: Number(m[2]), seq: Number(m[3]) }, q);
      },
      then: <T>(res: (v: { data: Row[]; error: null }) => T) => Promise.resolve(run()).then(res),
    };
    return q;
  });
  return { from } as unknown as SupabaseClient & { from: ReturnType<typeof vi.fn> };
}

describe("allergenTagsByRevision", () => {
  it("reads one page for small sets, skips empty lists, and keyset-pages at/past 1,000 rows", async () => {
    const small = stubIngredients([
      { food_revision_id: 1, allergen_tags: ["dairy"], seq: 0, raw_text: null, name: "" },
      { food_revision_id: 1, allergen_tags: [], seq: 1, raw_text: "Milk, salt.", name: "Milk" },
    ]);
    expect([(await allergenTagsByRevision(small, [1])).tags.get(1), small.from.mock.calls.length]).toEqual([["dairy"], 1]);
    const empty = stubIngredients([]);
    expect([(await allergenTagsByRevision(empty, [])).tags.size, empty.from.mock.calls.length]).toEqual([0, 0]);
    const paged = stubIngredients(dense(7, 1250, "peanut"));
    const over = await allergenTagsByRevision(paged, [7]);
    expect(paged.from.mock.calls.length).toBeGreaterThan(1);
    expect([over.tags.get(7), over.names.get(7)?.length]).toEqual([["peanut"], 1250]);
    const exact = await allergenTagsByRevision(stubIngredients(dense(3, 1000, "soy")), [3]);
    expect([exact.tags.get(3), exact.names.get(3)?.length]).toEqual([["soy"], 1000]);
  });
});
