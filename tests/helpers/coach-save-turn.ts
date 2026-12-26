/** In-memory `coach_save_turn` (W088) and `coach_save_turn_memory` played through a test fake's `from`. */
type Result = { data?: unknown; error: { code?: string; message?: string; details?: string } | null };
type Builder = { [method: string]: (...args: unknown[]) => Builder } & PromiseLike<Result>;
type Fake = { from: (table: string) => Builder; rpc?: (fn: string, args: Record<string, unknown>) => Promise<unknown> };
async function saveTurn(admin: Fake, args: Record<string, unknown>): Promise<Result> {
  const threadId = args.p_thread_id as string;
  if (args.p_new_title !== null) {
    const { error } = await admin.from("coach_threads").insert({ id: threadId, user_id: args.p_user_id,
      title: args.p_new_title, kind: args.p_kind }) as Result;
    if (error) return { data: null, error };
  }
  let rows = args.p_rows as { id: string; seq: number }[];
  for (let attempt = 1; ; attempt += 1) {
    const landed: string[] = []; let conflict = false;
    for (const row of rows) {
      const { error } = await admin.from("coach_messages").insert(row) as Result;
      if (error?.code === "23505" && `${error.message ?? ""} ${error.details ?? ""}`.includes("coach_messages_thread_seq")) {
        conflict = true; break;
      }
      if (error?.code === "23505") return { data: null, error: { code: "P0001", message: "coach_message_exists" } };
      if (error) return { data: null, error };
      landed.push(row.id);
    }
    if (!conflict) break;
    if (landed.length) await admin.from("coach_messages").delete().in("id", landed);
    if (attempt >= 3) return { data: null, error: { code: "P0001", message: "coach_seq_busy" } };
    const { data } = await admin.from("coach_messages").select("seq").eq("thread_id", threadId)
      .order("seq", { ascending: false }).limit(1).maybeSingle() as Result;
    const first = ((data as { seq: number } | null)?.seq ?? 0) + 1;
    rows = rows.map((row, i) => ({ ...row, seq: first + i }));
  }
  await admin.from("coach_threads").update({ last_message_at: new Date().toISOString(),
    ...(args.p_summary !== null ? { summary: args.p_summary } : {}) }).eq("id", threadId);
  return { data: rows.map(({ id, seq }) => ({ id, seq })), error: null };
}
/** Every fact is kept; what the database refuses is proven in tests/migrations/coach-memories-db.test.ts. */
async function saveTurnMemory(admin: Fake, args: Record<string, unknown>): Promise<Result> {
  const memory = (args.p_ops as { op: string; id: string; rev?: number; body?: string }[])
    .map(({ op, id, rev = 0, body = "the forgotten fact" }) => ({ id, op, status: "kept", rev: rev + 1, body }));
  const rows = (args.p_rows as { tool_calls: object }[]).map((r, i, all) => i < all.length - 1 ? r : { ...r, tool_calls: { ...r.tool_calls, memory } });
  const { data, error } = await saveTurn(admin, { ...args, p_rows: rows });
  return { data: error ? null : { memory, rows: data }, error };
}
export function withCoachSaveTurn<T>(admin: T): T {
  const fake = admin as unknown as Fake; if (!fake || typeof fake.from !== "function") return admin;
  const own = fake.rpc?.bind(fake);
  return Object.assign(Object.create(Object.getPrototypeOf(fake)), fake, { rpc: (fn: string, args: Record<string, unknown>) =>
    fn === "coach_save_turn" ? saveTurn(fake, args) : fn === "coach_save_turn_memory" ? saveTurnMemory(fake, args) : own ? own(fn, args) : Promise.resolve({ data: null, error: null }) }) as T;
}
