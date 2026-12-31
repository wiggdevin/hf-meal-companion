/**
 * Server-recorded coach Undo (audit 2026-10-04 P1 #6, C4) & receipt cards (coach-undo-receipt.md §6.5).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { genericCard, receiptCard, type ReceiptRow } from "@/lib/coach/undo-receipt-card";
import { isServerUndoable, receiptServerUndoable } from "@/lib/coach/undo-types";
import { decodeCursor, LIST_LIMIT, listUndos, performUndo, recordUndo } from "@/lib/server/coach-undo";
import { httpStatus, makeFakeSupabase, routeParams, type Db, type Row } from "./_w4c3_undo_thread_harness";

vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/lib/capabilities", async (orig) => ({ ...(await orig<typeof import("@/lib/capabilities")>()), coachEnabled: () => true }));

const { requireUser } = await import("@/lib/server/auth");
const { GET: listRoute, POST: recordRoute } = await import("@/app/api/coach/undo/route");
const { POST: undoRoute } = await import("@/app/api/coach/undo/[id]/route");
const [A, B] = ["aaaaaaaa-0000-4000-8000-00000000000a", "bbbbbbbb-0000-4000-8000-00000000000b"];
const [THREAD, MESSAGE] = ["3f1b1a2c-0000-4000-8000-000000000001", "3f1b1a2c-0000-4000-8000-000000000011"];
const [ENTRY, RECIPE] = ["3f1b1a2c-0000-4000-8000-0000000000e1", "3f1b1a2c-0000-4000-8000-0000000000c1"];
const [DATE, NOW, WEEK_MS] = ["2026-10-05", new Date("2026-10-05T12:00:00.000Z"), 7 * 86_400_000] as const;
const CURSOR_RE = /^created_at\.lt\."([^"]+)",and\(created_at\.eq\."([^"]+)",id\.lt\.([0-9a-f-]+)\)$/;
const actions = [
  ["act-log", "log_meal"], ["act-water", "log_water", DATE], ["act-skip", "skip_slot"], ["act-restore", "restore_slot"],
  ["act-recipe", "save_recipe"], ["act-avoid", "add_to_avoid"], ["act-eats", "add_to_eats"],
  ["act-unavoid", "remove_from_avoid"], ["act-uneats", "remove_from_eats"], ["act-weight", "log_weight"],
  ["act-move", "move_slot"], ["act-run", "move_workout"], ["act-del", "delete_entry"], ["act-late", "delete_entry"], ["act-place", "log_meal"],
].map(([actionId, kind, date]) => ({ actionId, kind, ...(date ? { date } : {}) }));
const seed = (): Db => ({
  coach_messages: [{ id: MESSAGE, thread_id: THREAD, user_id: A,
    tool_calls: { actions, composed: [{ wish: "eggs", items: [{ foodRefId: "egg", grams: 100 }] }] } }],
  coach_action_undos: [], log_entries: [{ id: ENTRY, user_id: A, rev: 3, deleted_at: null }],
  water_log: [{ user_id: A, local_date: DATE, cups: 6, rev: 2 }], plan_days: [],
  recipes: [{ id: RECIPE, user_id: A, rev: 1, deleted_at: null }], food_membership_revisions: [],
});

function makeClient(db: Db, uid: string, clock: () => Date = () => NOW) {
  const outcome: { next: null | { error: string } } = { next: null };
  const recordRpc = (args: Row) => {
    const hit = db.coach_action_undos.find((r) => r.user_id === uid && r.action_id === args.p_action_id);
    if (hit) {
      if (hit.kind !== args.p_kind) return { status: "kind_mismatch" };
      if (args.p_undone && !hit.undone_at) hit.undone_at = clock().toISOString();
      return { status: "ok", row: { ...hit } };
    }
    const msg = args.p_source_message
      ? db.coach_messages.find((m) => m.id === args.p_source_message && m.user_id === uid
        && (((m.tool_calls as { composed?: Row[] }).composed ?? [])[Number(args.p_source_card)]?.items as unknown[])?.length)
      : db.coach_messages.find((m) => m.user_id === uid && (!args.p_thread_id || m.thread_id === args.p_thread_id)
        && ((m.tool_calls as { actions: Row[] }).actions ?? []).some((x) => x.actionId === args.p_action_id));
    if (!msg) return { status: "unknown_action" };
    if (!args.p_source_message) {
      const issued = (msg.tool_calls as { actions: Row[] }).actions.find((x) => x.actionId === args.p_action_id)!;
      if (issued.kind !== args.p_kind) return { status: "kind_mismatch" };
      const inv = args.p_inverse as Row;
      if (["date", "slot", "name"].some((f) => typeof issued[f] === "string" && f in inv && inv[f] !== issued[f]))
        return { status: "target_mismatch" };
    }
    const t = clock();
    const row = { id: crypto.randomUUID(), user_id: uid, thread_id: msg.thread_id, message_id: msg.id,
      action_id: args.p_action_id, kind: args.p_kind, inverse: args.p_inverse, expected_rev: args.p_expected_rev,
      created_at: t.toISOString(), expires_at: new Date(t.getTime() + WEEK_MS).toISOString(),
      undone_at: args.p_undone ? t.toISOString() : null };
    db.coach_action_undos.push(row);
    return { status: "ok", row: { ...row } };
  };
  const rpc = vi.fn(async (name: string, args: Row) => {
    if (name === "record_coach_undo") return { data: recordRpc(args), error: null };
    const rec = db.coach_action_undos.find((r) => r.id === args.p_undo_id && r.user_id === uid);
    if (!rec) return { data: { status: "not_found" }, error: null };
    if (rec.undone_at) return { data: { status: "already_undone" }, error: null };
    if (!args.p_local && Date.parse(String(rec.expires_at)) <= clock().getTime())
      return { data: { status: "expired" }, error: null };
    if (!args.p_local && outcome.next) {
      const { error } = outcome.next; outcome.next = null; return { data: null, error: { message: error, code: "P0001" } };
    }
    rec.undone_at = clock().toISOString();
    return { data: { status: "undone", undone_at: rec.undone_at }, error: null };
  });
  const client = makeFakeSupabase(db, { uid, rpc, or: (expr) => {
    const m = CURSOR_RE.exec(expr); if (!m) throw new Error(`unexpected or: ${expr}`);
    return (r) => String(r.created_at) < m[1] || (r.created_at === m[1] && String(r.id) < m[3]);
  } });
  return { client, rpc, outcome };
}

let db: Db; let a: ReturnType<typeof makeClient>; let b: ReturnType<typeof makeClient>;
beforeEach(() => { db = seed(); a = makeClient(db, A); b = makeClient(db, B); });
const logTok = { kind: "log_meal", date: DATE, entryId: ENTRY, baseRev: 3 };
const waterTok = { kind: "log_water", date: DATE, cups: 2, after: 6, afterRev: 2 };
const rec = (actionId: string, kind: string, token: Row, extra: Row = {}) =>
  recordUndo(a.client, A, { actionId, kind, token, ...extra }, NOW);
const expectErr = async (p: Promise<unknown>, code: number, err: string) => expect(await httpStatus(p)).toEqual([code, err]);
const seedBulk = (count: number, tie = false) => {
  for (let i = 0; i < count; i += 1) db.coach_action_undos.push({
    id: `3f1b1a2c-0000-4000-8000-${String(i).padStart(12, "0")}`, user_id: A, thread_id: THREAD, message_id: MESSAGE,
    action_id: `bulk-${i}`, kind: "log_water", inverse: {}, expected_rev: null, undone_at: null,
    created_at: new Date(NOW.getTime() - (tie ? Math.floor(i / 2) : i) * 1000).toISOString(),
    expires_at: new Date(NOW.getTime() + 86_400_000).toISOString() });
};
describe("recordUndo & performUndo", () => {
  it("records, dedupes, checks kind/owner/target/composed source, and handles phone-only & offline meals", async () => {
    const view = await rec("act-log", "log_meal", logTok);
    expect(view).toMatchObject({ actionId: "act-log", kind: "log_meal", threadId: THREAD, messageId: MESSAGE,
      undoneAt: null, serverUndoable: true, expiresAt: "2026-10-12T12:00:00.000Z", target: { date: DATE, entryId: ENTRY } });
    expect([db.coach_action_undos[0], (await rec("act-log", "log_meal", logTok)).id])
      .toEqual([expect.objectContaining({ user_id: A, expected_rev: 3, inverse: logTok }), view.id]);
    await expectErr(rec("act-log", "log_water", waterTok), 409, "undo_kind_mismatch");
    expect(db.coach_action_undos).toHaveLength(1);
    await expectErr(rec("invented", "log_meal", logTok), 404, "unknown_action");
    await expectErr(rec("act-water", "log_meal", logTok), 409, "undo_kind_mismatch");
    await expectErr(recordUndo(b.client, B, { actionId: "act-log", kind: "log_meal", token: logTok }, NOW), 404, "unknown_action");
    await expectErr(rec("act-water", "log_water", { ...waterTok, date: "2026-10-01" }), 409, "undo_target_mismatch");
    const card = await recordUndo(a.client, A, { actionId: "tapped-1", kind: "log_meal", token: logTok,
      source: { messageId: MESSAGE, cardIndex: 0 } }, NOW);
    expect(card).toMatchObject({ actionId: "tapped-1", messageId: MESSAGE, serverUndoable: true });
    expect(a.rpc).toHaveBeenLastCalledWith("record_coach_undo", expect.objectContaining({ p_source_message: MESSAGE, p_source_card: 0 }));
    await expectErr(recordUndo(a.client, A, { actionId: "tapped-2", kind: "log_meal", token: logTok,
      source: { messageId: MESSAGE, cardIndex: 3 } }, NOW), 404, "unknown_action");
    const wt = await rec("act-weight", "log_weight", { kind: "log_weight", date: DATE, previousLb: null, tz: "UTC" });
    expect(wt.serverUndoable).toBe(false);
    await expectErr(performUndo(a.client, A, wt.id, {}, NOW), 422, "undo_local_only");
    db.coach_action_undos = [];
    expect((await rec("act-log", "log_meal", { ...logTok, baseRev: null })).serverUndoable).toBe(true);
    expect([db.coach_action_undos[0].expected_rev,
      (await rec("act-water", "log_water", { kind: "log_water", date: DATE, cups: 2 })).serverUndoable]).toEqual([1, false]);
  });
  it("handles undone-first, closing, local mark, repeat 409, cross-user 404, expiry, and list marks", async () => {
    const marked = await rec("act-water", "log_water", waterTok, { undone: true });
    expect([marked.undoneAt, (await rec("act-water", "log_water", waterTok)).undoneAt]).toEqual([NOW.toISOString(), NOW.toISOString()]);
    await expectErr(performUndo(a.client, A, marked.id, {}, NOW), 409, "undo_already_undone");
    expect(db.water_log[0].cups).toBe(6);
    const open = await rec("act-log", "log_meal", logTok);
    expect((await performUndo(a.client, A, open.id, {}, NOW)).undoneAt).toBe(NOW.toISOString());
    expect(a.rpc).toHaveBeenCalledWith("perform_coach_undo", { p_undo_id: open.id, p_local: false });
    await expectErr(performUndo(a.client, A, open.id, {}, NOW), 409, "undo_already_undone");
    expect((await listUndos(b.client, B, {}, NOW)).undos).toEqual([]);
    await expectErr(performUndo(b.client, B, open.id, {}, NOW), 404, "not_found");
    expect(b.rpc).not.toHaveBeenCalled();
    db.coach_action_undos = [];
    const reopen = await rec("act-log", "log_meal", logTok);
    expect(await rec("act-log", "log_meal", logTok, { undone: true })).toMatchObject({ id: reopen.id, undoneAt: NOW.toISOString() });
    expect(a.rpc).toHaveBeenLastCalledWith("record_coach_undo",
      expect.objectContaining({ p_action_id: "act-log", p_kind: "log_meal", p_undone: true }));
    const loc = await rec("act-restore", "restore_slot", { kind: "restore_slot", date: DATE, slot: "meal-1" });
    expect((await performUndo(a.client, A, loc.id, { local: true }, NOW)).undoneAt).toBe(NOW.toISOString());
    expect(a.rpc).toHaveBeenCalledWith("perform_coach_undo", { p_undo_id: loc.id, p_local: true });
    const later = new Date(NOW.getTime() + WEEK_MS + 1); const late = makeClient(db, A, () => later);
    const exp = await rec("act-recipe", "save_recipe", { kind: "save_recipe", recipeId: RECIPE, rev: 1 });
    await expectErr(performUndo(late.client, A, exp.id, {}, later), 410, "undo_expired");
    expect((await listUndos(late.client, A, {}, later)).undos.find((u) => u.id === exp.id))
      .toMatchObject({ expired: true, serverUndoable: false, undoneAt: null });
    expect(await recordUndo(late.client, A, { actionId: "act-recipe", kind: "save_recipe",
      token: { kind: "save_recipe", recipeId: RECIPE, rev: 1 }, undone: true }, later))
      .toMatchObject({ undoneAt: later.toISOString(), expired: true });
    const avoid = await rec("act-avoid", "add_to_avoid", { kind: "add_to_avoid", foodRefId: "r", localId: null,
      previous: null, name: "Watermelon, raw", nameNorm: "forged", markRev: 1_800_000_000_000 });
    expect(db.coach_action_undos.find((r) => r.action_id === "act-avoid"))
      .toMatchObject({ inverse: { nameNorm: "watermelon" }, expected_rev: 1_800_000_000_000 });
    expect([avoid.serverUndoable,
      (await rec("act-uneats", "remove_from_eats", { kind: "remove_from_eats", foodRefId: "r",
        localId: null, previous: { status: "eats", note: null }, name: "Kale" })).serverUndoable,
      (await rec("act-eats", "add_to_eats", { kind: "add_to_eats", foodRefId: "r", localId: null,
        previous: { status: "avoid", note: "old" }, name: "Kale", appliedNote: "new" })).serverUndoable]).toEqual([true, false, false]);
  });
  it("gives another phone what it needs for the changes that any phone can take back, on the read of that one change alone", async () => {
    const token = { kind: "move_slot", date: DATE, slot: "meal-1", time: "09:00", previousTime: null, appliedUnder: { rulesVersion: 4 } }, read = async (c: typeof a, uid: string, filter: object, at = NOW) => (await listUndos(c.client, uid, filter, at)).undos;
    const view = await rec("act-move", "move_slot", token); expect(view).toMatchObject({ serverUndoable: false, phoneUndoable: true }); expect(view.token).toBeUndefined();
    expect((await read(a, A, { threadId: THREAD }))[0]).toEqual(view); expect(await read(a, A, { actionId: "act-move" })).toEqual([{ ...view, token }]); expect(await read(b, B, { actionId: "act-move" })).toEqual([]);
    const [late] = await read(a, A, { actionId: "act-move" }, new Date(NOW.getTime() + WEEK_MS + 1)); expect([late.expired, late.phoneUndoable, late.token]).toEqual([true, undefined, undefined]);
    await rec("act-move", "move_slot", token, { undone: true }); expect((await read(a, A, { actionId: "act-move" }))[0]).not.toHaveProperty("token");
    const phone = async (id: string, kind: string, t: Row) => { await rec(id, kind, { kind, ...t }); const [r] = await read(a, A, { actionId: id }); return [r.serverUndoable, r.phoneUndoable === true, r.token !== undefined]; };
    expect(await phone("act-run", "move_workout", { before: [], after: [] }), "the training plan is on one phone").toEqual([false, false, false]); expect(await phone("act-weight", "log_weight", { date: DATE, previousLb: null, tz: "UTC" })).toEqual([false, false, false]);
    expect(await phone("act-del", "delete_entry", { date: DATE, items: [] })).toEqual([false, true, true]); expect(await phone("act-late", "delete_entry", { date: DATE, items: [], waiting: { id: "w" } }), "it waits on that phone").toEqual([false, false, false]);
    expect(await phone("act-log", "log_meal", logTok), "the server does this one").toEqual([true, false, false]); expect(await phone("act-place", "log_meal", { ...logTok, instead: { slot: "meal-1" } })).toEqual([false, true, true]);
  });
  it.each([["undo_conflict", 409, "undo_conflict"], ["undo_not_synced", 409, "undo_not_synced"],
    ["undo_local_only", 422, "undo_local_only"], ["deadlock detected", 502, "undo_failed"],
  ])("maps %s to %i %s", async (raised, code, error) => {
    const view = await rec("act-log", "log_meal", logTok); a.outcome.next = { error: raised };
    await expectErr(performUndo(a.client, A, view.id, {}, NOW), code, error);
    expect(db.coach_action_undos[0].undone_at).toBeNull();
  });
});
describe("paging, routes, receipt cards & legacy records", () => {
  const asUser = (userId: string, client: unknown) => vi.mocked(requireUser).mockResolvedValue({ userId, client: client as never });
  const getPage = async (qs: string) =>
    (await (await listRoute(new Request(`http://x/api/coach/undo${qs}`))).json()) as { undos: unknown[]; next: string | null };
  it("pages tied timestamps, ends full pages cleanly, and serves HTTP routes + validation", async () => {
    seedBulk(LIST_LIMIT + 5, true);
    const p1 = await listUndos(a.client, A, { threadId: THREAD }, NOW);
    const p2 = await listUndos(a.client, A, { threadId: THREAD, before: decodeCursor(p1.next!)! }, NOW);
    expect([p1.undos.length, p2.undos.length, p2.next,
      new Set([...p1.undos, ...p2.undos].map((u) => u.actionId)).size]).toEqual([LIST_LIMIT, 5, null, LIST_LIMIT + 5]);
    db.coach_action_undos = []; seedBulk(LIST_LIMIT);
    expect((await listUndos(a.client, A, { threadId: THREAD }, NOW)).next).toBeNull();
    db.coach_action_undos = []; seedBulk(LIST_LIMIT + 1); asUser(A, a.client);
    const h1 = await getPage(`?threadId=${THREAD}`);
    const h2 = await getPage(`?threadId=${THREAD}&before=${encodeURIComponent(h1.next!)}`);
    expect([h1.undos.length, h2.undos.length, h2.next]).toEqual([LIST_LIMIT, 1, null]);
    db.coach_action_undos = [];
    const created = await recordRoute(new Request("http://x/api/coach/undo", { method: "POST",
      body: JSON.stringify({ actionId: "act-log", kind: "log_meal", token: logTok, threadId: THREAD }) }));
    const { undo } = await created.json() as { undo: { id: string } };
    expect([created.status, (await getPage(`?threadId=${THREAD}`)).undos.length]).toEqual([200, 1]);
    const post = () => undoRoute(new Request("http://x", { method: "POST", body: "{}" }), routeParams(undo.id));
    const [r1, r2] = [await post(), await post()];
    expect([r1.status, await r1.json()]).toEqual([200,
      expect.objectContaining({ performed: "server", undo: expect.objectContaining({ id: undo.id }) })]);
    expect([r2.status, await r2.json()]).toEqual([409, expect.objectContaining({ error: "undo_already_undone" })]);
    expect([(await listRoute(new Request("http://x/api/coach/undo?threadId=nope"))).status,
      (await listRoute(new Request("http://x/api/coach/undo?before=yesterday"))).status]).toEqual([400, 400]);
    asUser(B, b.client); expect([(await post()).status, (await getPage("")).undos]).toEqual([404, []]);
  });
  it("renders meal/recipe/slot/mismatch/incomplete cards and enforces serverUndoable & E2", () => {
    const meta = (kind: string, sourceCheck: string | null = "match") => ({ kind, createdAt: NOW.toISOString(), sourceCheck });
    const row = (kind: string, applied: Row, sc = "match"): ReceiptRow =>
      ({ id: "r1", action_id: "act-1", kind, source: { messageId: MESSAGE, cardIndex: 0 }, source_check: sc, applied });
    const meal = { entryId: "e1", date: DATE, slot: "meal-2", eatenAt: NOW.toISOString(), rev: 1, title: null,
      items: [{ itemId: "i1", foodRefId: "f1", name: "Eggs", grams: 100 }, { itemId: "i2", foodRefId: "f2", name: null, grams: null }] };
    const recipe = { recipeId: "r1", rev: 1, name: "Eggs on toast", revisionId: "v1",
      items: [{ seq: 0, foodRefId: "f1", name: "Eggs", grams: 120 }, { seq: 1, foodRefId: "f3", name: "Toast", grams: 40 }] };
    const slot = { date: "2026-10-06", slot: "meal-3", rev: 4, before: null, after: { baseMealId: null, mutationId: "m-1",
      components: [{ name: "beef mince", qty: 150, unit: "g", role: "protein", macros: {} },
        { name: "rice", qty: 1, unit: "cup", role: "carb", macros: {} }] } };
    const open = { undoneAt: null, expired: false };
    const cardOf = (k: string, app: Row, sc = "match") => receiptCard(meta(k, sc), row(k, app, sc));
    expect(cardOf("log_meal", meal)).toEqual({ type: "receipt", kind: "log_meal", title: "Logged meal 2 on Mon, Oct 5",
      date: DATE, slot: "meal-2", lines: [{ name: "Eggs", grams: 100 }, { name: null, grams: null }],
      messageId: MESSAGE, sourceCheck: "match", complete: true });
    expect(cardOf("save_recipe", recipe)).toMatchObject({ title: 'Saved the recipe "Eggs on toast"', date: DATE,
      slot: null, complete: true, lines: [{ name: "Eggs", grams: 120 }, { name: "Toast", grams: 40 }] });
    expect(cardOf("set_slot_meal", slot)).toMatchObject({ title: "Put Beef mince in meal 3 on Tue, Oct 6",
      date: "2026-10-06", slot: "meal-3", complete: true, lines: [{ name: "beef mince", grams: 150 }, { name: "rice", grams: null }] });
    expect(cardOf("set_slot_meal", { ...slot, after: { ...slot.after, title: "Chilli" } }))
      .toMatchObject({ title: "Put Chilli in meal 3 on Tue, Oct 6" });
    const bad = cardOf("set_slot_meal", slot, "mismatch");
    if (bad.type !== "receipt") throw new Error("expected receipt card");
    expect([bad.sourceCheck, bad.messageId, bad.complete, receiptServerUndoable(open, bad)]).toEqual(["mismatch", null, true, false]);
    for (const read of [null, row("save_recipe", recipe), row("log_meal", { date: "x" })]) {
      const c = receiptCard(meta("log_meal"), read);
      expect([c, receiptServerUndoable(open, c)]).toEqual([{ type: "receipt", kind: "log_meal", title: "Coach change",
        lines: [], date: DATE, slot: null, messageId: null, sourceCheck: "match", complete: false }, false]);
    }
    const ok = cardOf("log_meal", meal);
    expect([receiptServerUndoable(open, ok), receiptServerUndoable({ undoneAt: "x", expired: false }, ok),
      receiptServerUndoable({ undoneAt: null, expired: true }, ok), receiptServerUndoable(open, cardOf("log_meal", meal, "none")),
      receiptServerUndoable(open, genericCard("log_meal"))]).toEqual([true, false, false, false, false]);
    for (const k of ["log_meal", "set_slot_meal", "save_recipe", "log_water"])
      expect(genericCard(k)).toEqual({ type: "generic", kind: k, title: "Coach change" });
    expect([isServerUndoable("save_recipe", { kind: "save_recipe", recipeId: "r1", rev: 1 }),
      isServerUndoable("log_meal", { date: DATE, entryId: "e1", baseRev: 3 })]).toEqual([false, true]);
  });
});
