/** The account's food lists on the server, in memory: the marks by name, the stored rows of the foods, and the notes, with the rules of `set_food_membership` and `save_food_note`. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { adoptServerMemberships, foodMembershipWriteMark } from "@/lib/foods/prefs-client";
import { normalizeFoodName } from "@/lib/foods/normalize";
import type { AccountHandle } from "@/lib/device/account";
import { loadStore, saveStore } from "@/lib/store";
import { allOps, deleteRow, putRow } from "@/lib/sync/idb";
import { applyResult } from "@/lib/sync/outbox";
import { newestQueuedMarks } from "@/lib/sync/queued-marks";

type Status = "eats" | "avoid" | null;
type Pref = { status: "eats" | "avoid"; note: string | null; rev: number };
type Args = Record<string, unknown>;
const none = { data: null, error: null };

export class FoodListsServer {
  online = true;
  /** The foods that have a row, by ref. */
  foods = new Map<string, string>();
  prefs = new Map<string, Pref>();
  marks = new Map<string, { status: Status; note: string | null; rev: number }>();
  private notes = new Map<string, string | null>();
  private seen = new Map<string, Args>();

  add(ref: string, name: string, status: Status = null, note: string | null = null): void {
    this.foods.set(ref, name); if (!status) return;
    this.prefs.set(ref, { status, note, rev: 1 }); this.marks.set(normalizeFoodName(name), { status, note, rev: 1 });
  }
  private refsOf = (name: string) => [...this.foods].filter(([, food]) => normalizeFoodName(food) === name).map(([ref]) => ref);
  mark({ p_name_norm, p_status, p_note, p_rev, p_op_id }: Args): Args {
    const prior = this.seen.get(String(p_op_id)); if (prior) return { ...prior, duplicate: true };
    const name = normalizeFoodName(String(p_name_norm)), status = p_status as Status, old = this.marks.get(name), kept = this.notes.has(name);
    const note = kept ? this.notes.get(name)! : (p_note as string | null) ?? null, rev = Math.max(Number(p_rev), (old?.rev ?? -1) + 1);
    this.marks.set(name, { status, rev, note: kept ? note : note ?? old?.note ?? null });
    for (const ref of this.refsOf(name)) {
      const row = this.prefs.get(ref);
      if (status === null) this.prefs.delete(ref); else this.prefs.set(ref, { status, note: kept ? note : note ?? row?.note ?? null, rev: (row?.rev ?? 0) + 1 });
    }
    const done = { rev, status, updated: 1, truncated: false }; this.seen.set(String(p_op_id), done); return { ...done, duplicate: false };
  }
  private saveNote({ p_food_ref_id, p_base_rev, p_expected_note, p_note }: Args) {
    const row = this.prefs.get(String(p_food_ref_id)); if (!row) return { data: null, error: { code: "22023", message: "food_not_found" } };
    if ((row.rev !== p_base_rev || row.note !== p_expected_note) && row.note !== p_note) return { data: null, error: { code: "40001", message: "note_conflict" } };
    const name = normalizeFoodName(this.foods.get(String(p_food_ref_id))!), note = p_note as string | null; this.notes.set(name, note);
    const mark = this.marks.get(name); if (mark) mark.note = note;
    for (const ref of this.refsOf(name)) { const pref = this.prefs.get(ref); if (pref && pref.note !== note) Object.assign(pref, { note, rev: pref.rev + 1 }); }
    return { data: { food_rows: 1, pref_rows: 1 }, error: null };
  }
  readonly client = {
    from: (table: string) => {
      const at: Args = {}, q = { select: () => q, eq: (column: string, value: unknown) => { at[column] = value; return q; },
        maybeSingle: async () => {
          if (!this.online) return { data: null, error: { message: "Failed to fetch" } };
          if (table === "user_food_prefs") { const row = this.prefs.get(String(at.food_ref_id)); return row ? { data: { food_ref_id: at.food_ref_id, ...row }, error: null } : none; }
          const mark = table === "food_membership_revisions" ? this.marks.get(String(at.name_norm)) : undefined; return mark ? { data: { rev: mark.rev }, error: null } : none;
        } };
      return q;
    },
    rpc: async (name: string, args: Args) => {
      if (!this.online) return { data: null, error: { message: "Failed to fetch" } };
      return name === "set_food_membership" ? { data: this.mark(args), error: null } : name === "save_food_note" ? this.saveNote(args) : { data: null, error: { message: name } };
    },
    auth: { getSession: async () => ({ data: { session: null }, error: null }) },
  } as unknown as SupabaseClient;

  /** One sync pass of the phone: its marks go up, and the marks and rows of the server come down. */
  async sync(h: AccountHandle): Promise<{ pull: { hasMore: boolean; projectionError: null } }> {
    if (!this.online) throw new Error("offline");
    for (const op of await allOps(h)) {
      if (op.entity !== "food_membership") continue;
      const { name_norm, status, note, rev } = op.payload, done = this.mark({ p_name_norm: name_norm, p_status: status, p_note: note, p_rev: rev, p_op_id: op.op_id });
      await applyResult(h, { op_id: op.op_id, status: "applied", rev: Number(done.rev), seq: 1 } as never, op, () => 5_000);
    }
    adoptServerMemberships(h, [...this.marks].map(([name_norm, mark]) => ({ name_norm, ...mark })), new Set(newestQueuedMarks(await allOps(h)).keys()), foodMembershipWriteMark());
    for (const ref of this.foods.keys()) { const row = this.prefs.get(ref); await (row ? putRow(h, "user_food_prefs", ref, { food_ref_id: ref, ...row }) : deleteRow(h, "user_food_prefs", ref)); }
    // A phone has no foods after a page load until it reads them here, each with the id of its row. One that was made on this phone keeps its own id.
    const store = loadStore(), own = Object.values(store.foods), queued = newestQueuedMarks(await allOps(h));
    saveStore({ ...store, foods: Object.fromEntries([...this.foods].map(([ref, name]) => {
      const key = normalizeFoodName(name), mark = queued.get(key) ?? this.marks.get(key), id = own.find((food) => food.name === name)?.id ?? `row-${ref}`;
      return [id, { ...(store.foods[id] ?? { id, name, role: "protein", unit: "g", perUnit: { protein: 0, carbs: 0, fat: 0 }, updatedAt: "2026-10-01T00:00:00Z" }), status: mark?.status ?? "neutral", note: mark?.note ?? undefined }];
    })) as typeof store.foods });
    return { pull: { hasMore: false, projectionError: null } };
  }
}
