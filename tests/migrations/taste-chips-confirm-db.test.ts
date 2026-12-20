// Phase 18 W5b-2 (20261220090000–090200): taste_chips_confirm/undo, RLS, coach taste_v1, race.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { CUISINES } from "@/lib/profile/cuisines";
import { HAS_DB, pgEnvFromUrl, runSql } from "../helpers/supabase";
import { asRole, ins, readDown, readMig, seedUsers, seq, sqlJson, tx, txLines } from "./_mig-b-helpers";

const [UP, MODE_UP, MODE_DOWN] = [readMig("20261220090000_taste_chip_receipts.sql"),
  readMig("20261220090100_coach_undo_taste_mode.sql"), readDown("20261220090100_coach_undo_taste_mode.down.sql")];
const [A, B] = ["a0000000-0000-4000-8000-0000000000a1", "b0000000-0000-4000-8000-0000000000b2"];
const USERS: [string, string][] = [[A, "w5b2-a@meal-companion.test"], [B, "w5b2-b@meal-companion.test"]];
const [US, RCPT, US_COLS] = ["user_settings", "taste_chip_receipts", "user_id, first_opened_at, rev, diet_prefs"];
const PREFS = { flags: ["no_gluten"], text: "no gluten please", water: { unit: "ml", goal: "manual" },
  widget: { ring: "protein" }, taste: { dislikes: ["t:soft"] } };
type Out = { diet_prefs: { taste: { dislikes: string[] } }; cuisines: string[]; rev: number; feed: number };
const dc = (dislikes: string[], cuisines: string[] = []) => ({ dislikes, cuisines });
const pr = (dislikes: string[], extra: object = {}) => ({ ...PREFS, ...extra, taste: { dislikes } });
const arr = (vs: readonly string[]) => `array[${vs.map((v) => `'${v.replaceAll("'", "''")}'`).join(",")}]::text[]`;
const act = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const parse = (l: string): Out => JSON.parse(l.startsWith("R:") ? l.slice(2) : l);
const jsonOf = (s: string) => s.split("\n").filter((l) => /^(\{|R:)/.test(l)).map(parse);
const usIns = (rev: number, p: unknown, c = "", v = "") => ins(US, `${US_COLS}${c}`, `'${A}', now(), ${rev}, ${sqlJson(p)}${v}`);
const seed = (...s: string[]) =>
  tx(seedUsers(USERS), usIns(3, PREFS, ", cuisines, slot_times", `, '{italian}', '{"meal_1":"08:00"}'::jsonb`), ...s);
const run = (...s: string[]) => jsonOf(seed(...s));
const cf = (n: number, d: string[], c: string[], u = A, src = "settings", coach = "null") =>
  `select public.taste_chips_confirm('${u}', '${act(n)}', '${src}', ${arr(d)}, ${arr(c)}, ${coach}) - 'settings';`;
const un = (n: number, u = A) => `select public.taste_chips_undo('${u}', '${act(n)}') - 'settings';`;
const row = (u = A) => `select 'R:' || (jsonb_build_object('rev', rev, 'diet_prefs', diet_prefs, 'cuisines', to_jsonb(cuisines), ` +
  `'slot_times', slot_times, 'feed', (select count(*) from change_log where user_id = '${u}' and entity = '${US}')))::text ` +
  `from ${US} where user_id = '${u}';`;
const op = (rev: number, p: unknown) => `select public.apply_sync_op('${A}', jsonb_build_object('op_id', gen_random_uuid(), ` +
  `'entity', '${US}', 'entity_id', 'settings', 'kind', 'update', 'base_rev', ${rev}, 'payload', ${sqlJson(p)}))->>'status';`;
const [manual, again, f49] = [pr(["t:soft"]), pr(["t:soft", "t:bitter"]), seq(49, (i) => `f:food ${i}`)];
const other = pr(["t:soft", "t:sour"], { water: { unit: "oz", goal: "auto" } });
const water = pr(["t:soft", "t:bitter"], { water: { unit: "oz" } });
const m = (got: unknown, want: object) => expect(got).toMatchObject(want);
const RCPT_COLS = "user_id, action_id, source, requested_dislikes, requested_cuisines, added_dislikes, " +
  "added_cuisines, present_dislikes, present_cuisines, capped_dislikes, capped_cuisines";
const [BT, SF, SR, KR, IT, JP] = ["t:bitter", "t:soft", "t:sour", "korean", "italian", "japanese"];
describe("the cuisine vocabulary (static)", () => {
  it("the request check's list equals CUISINES", () => {
    const fn = UP.slice(UP.indexOf("create function public._taste_chips_request_valid"));
    expect([...(/array\[([^\]]*)\]::text\[\]/.exec(fn)?.[1] ?? "").matchAll(/'([a-z_]+)'/g)].map((x) => x[1])).toEqual([...CUISINES]);
  });
});
describe.skipIf(!HAS_DB)("taste_chips_confirm and taste_chips_undo", () => {
  it.each([
    ["adds only missing chips, keeps every other diet_prefs key and column, and feeds the change log",
      [cf(1, [SF, BT], [IT, KR]), row()], [[0, { status: "applied", added: dc([BT], [KR]), present: dc([SF], [IT]), capped: dc([]) }]],
      [1, { rev: 4, cuisines: [IT, KR], slot_times: { meal_1: "08:00" }, feed: 1, diet_prefs: again }]],
    ["a repeat of the same action answers the stored receipt and writes nothing; another request is refused",
      [cf(1, [BT], []), cf(1, [BT], []), cf(1, ["t:spicy_hot"], []), cf(1, [BT], [], A, "onboarding"), row()],
      [[0, { status: "applied", added: dc([BT]) }], [1, { status: "existing", added: dc([BT]) }], [4, { rev: 4, feed: 1 }]],
      [2, { status: "action_conflict" }], [3, { status: "action_conflict" }]],
    ["overlapping confirms in one tab: the second adds only what the first did not; Undo of the second leaves the first's key",
      [cf(1, [BT], [KR]), cf(2, [BT, SR], [KR, JP]), un(2), row()],
      [[1, { added: dc([SR], [JP]), present: dc([BT], [KR]) }], [2, { status: "undone", removed: dc([SR], [JP]), gone: dc([]) }],
        [3, { cuisines: [IT, KR], diet_prefs: again }]]],
    ["a confirm against a row another device already changed reads that row under the lock",
      [op(3, { diet_prefs: other, cuisines: [IT, KR] }), cf(1, [SR, BT], [KR, "african"]), row()],
      [[0, { added: dc([BT], ["african"]), present: dc([SR], [KR]) }],
        [1, { cuisines: [IT, KR, "african"], diet_prefs: pr([SF, SR, BT], { water: other.water }) }]]],
    ["Undo after a later manual removal leaves it removed, reports it gone, and writes nothing; a second Undo is a no-op",
      [cf(1, [BT], [KR]), op(4, { diet_prefs: manual }), row(), un(1), row(), un(1), row()],
      [[1, { rev: 5, feed: 2 }], [2, { status: "undone", removed: dc([], [KR]), gone: dc([BT]) }],
        [3, { rev: 6, feed: 3, cuisines: [IT], diet_prefs: manual }],
        [4, { status: "already_undone", removed: dc([], [KR]), gone: dc([BT]) }], [5, { rev: 6, feed: 3 }]]],
    ["a key the user removed and added again since is the user's: Undo leaves it and reports it gone",
      [cf(1, [BT], [KR]), op(4, { diet_prefs: manual, cuisines: [IT] }), op(5, { diet_prefs: again, cuisines: [IT, KR] }), un(1), row()],
      [[1, { status: "undone", removed: dc([]), gone: dc([BT], [KR]) }], [2, { rev: 6, feed: 3, diet_prefs: again, cuisines: [IT, KR] }]]],
    ["an unrelated edit keeps the hold: Undo still removes the key",
      [cf(1, [BT], []), op(4, { diet_prefs: water, slot_times: { meal_1: "09:00" } }), un(1), row()],
      [[1, { removed: dc([BT]), gone: dc([]) }], [2, { diet_prefs: { ...water, taste: { dislikes: [SF] } } }]]],
    ["deleting the settings row ends every hold: a key added back on a new row is the user's",
      [cf(1, [BT], []), `delete from ${US} where user_id = '${A}';`, usIns(1, { taste: { dislikes: [BT] } }), un(1)],
      [[1, { status: "undone", removed: dc([]), gone: dc([BT]) }]]],
    ["Undo with every added key gone writes nothing",
      [cf(1, [BT], []), op(4, { diet_prefs: PREFS }), un(1), row()],
      [[1, { removed: dc([]), gone: dc([BT]) }], [2, { rev: 5, feed: 2 }]]],
    ["never passes 50 dislikes or 6 cuisines; at the cap nothing is written and the receipt adds nothing", null,
      [[0, { added: dc([BT], ["african"]), present: dc(["f:food 3"]), capped: dc([SR], ["caribbean"]) }],
        [1, { status: "applied", added: dc([]), capped: dc(["t:spicy_hot"], ["european_other"]) }],
        [2, { rev: 2, feed: 1 }], [3, { status: "undone", removed: dc([]) }], [4, { removed: dc([BT], ["african"]) }],
        [5, { rev: 3, feed: 2 }]]],
  ] as [string, string[] | null, [number, object][], ...[number, object][]][])("%s", (_n, stmts, matches, ...equals) => {
    const out = stmts ? run(...stmts) : jsonOf(tx(seedUsers(USERS),
      usIns(1, { taste: { dislikes: f49 } }, ", cuisines", ", '{american,italian,korean,chinese,japanese}'"),
      cf(1, [BT, SR, "f:food 3"], ["african", "caribbean"]), cf(2, ["t:spicy_hot"], ["european_other"]), row(), un(2), un(1), row()));
    for (const [i, want] of matches) m(out[i], want);
    for (const [i, want] of equals) expect(out[i]).toEqual(want);
    if (!stmts) expect([out[2].diet_prefs.taste.dislikes.length, out[2].cuisines.length, out[5].diet_prefs.taste.dislikes])
      .toEqual([50, 6, f49]);
  });
  it("a phone op built before the confirm conflicts instead of overwriting it", () =>
    expect(txLines(/^conflict$/, seedUsers(USERS), usIns(3, PREFS), cf(1, [BT], []), op(3, { diet_prefs: PREFS }))).toContain("conflict"));
  it("refuses malformed requests (22023) and answers settings_not_synced without a row", () => {
    for (const s of [cf(1, ["t:nope"], []), cf(1, [], []), cf(1, [], ["martian"]), cf(1, [SF, SF], []),
      cf(1, [], [KR, KR]), cf(1, [SF], [], A, "jev"), cf(1, [SF], [], A, "coach")])
      expect(() => seed(s)).toThrow(/bad_chips|bad_source|bad_coach/);
    expect(run(cf(1, [SF], [], B))).toEqual([{ status: "settings_not_synced" }]);
  });
  it("the receipt is immutable except its one Undo transition", () => {
    const imm = (sql: string) => expect(() => seed(sql)).toThrow(/taste_receipt_immutable/);
    imm(`${cf(1, [BT], [])} update ${RCPT} set added_dislikes = '{}' where action_id = '${act(1)}';`);
    imm(`${cf(1, [BT], [])} ${un(1)} update ${RCPT} set undone_at = now(), removed_dislikes = '{}', ` +
      `removed_cuisines = '{}', gone_dislikes = '{}', gone_cuisines = '{}' where action_id = '${act(1)}';`);
  });
});
describe.skipIf(!HAS_DB)("RLS and two accounts", () => {
  it("owner-only reads; no client writes; no confirm or Undo for another account", () => {
    const out = tx(seedUsers(USERS), ins(US, US_COLS, `'${A}', now(), 1, '{}'), ('${B}', now(), 1, '{}'`), asRole(A),
      cf(1, [BT], []), `select 'A sees ' || count(*) from ${RCPT};`, "reset role;", asRole(B), `select 'B sees ' || count(*) ` +
      `from ${RCPT};`, `select 'B undo ' || (public.taste_chips_undo('${B}', '${act(1)}')->>'status');`, "reset role;",
      `select 'A rev ' || rev || ' ' || (diet_prefs->'taste'->>'dislikes') from ${US} where user_id = '${A}';`).split("\n");
    expect(out).toEqual(expect.arrayContaining(["A sees 1", "B sees 0", "B undo not_found", 'A rev 2 ["t:bitter"]']));
    for (const s of [`${asRole(B)} ${cf(2, [BT], [], A)}`, `${asRole(B)} ${un(1, A)}`])
      expect(() => seed(cf(1, [BT], []), s)).toThrow(/forbidden/);
    for (const w of [ins(RCPT, RCPT_COLS, `'${A}', '${act(9)}', 'settings', '{}','{}','{}','{}','{}','{}','{}','{}'`),
      `update ${RCPT} set undone_at = now();`, `delete from ${RCPT};`, `select public._taste_chips_undo_locked('${A}', '${act(1)}');`,
      "select * from taste_chip_holds;", "delete from taste_chip_holds;"])
      expect(() => seed(cf(1, [BT], []), asRole(A), w)).toThrow(/permission denied/);
  });
});
describe.skipIf(!HAS_DB)("the coach card: one record, undone from the receipt only", () => {
  const [MSG, CAU, RCU] = ["c0000000-0000-4000-8000-0000000000c3", "coach_action_undos", "public.record_coach_undo"];
  const card = { kind: "taste_chips_proposal", v: 1, id: "p1", cuisines: [{ key: KR, label: "Korean", p: 0.95 }],
    dislikes: [{ key: BT, label: "Bitter", p: 0.9 }, { key: SR, label: "Sour", p: 0.85 }] };
  const cfC = (n: number, d: string[], c: string[], proposalId = "p1", messageId = MSG) =>
    cf(n, d, c, A, "coach", sqlJson({ messageId, proposalId }));
  const recSql = `select 'REC ' || record_mode || ' ' || kind || ' ' || coalesce(undone_at::text, 'open') ` +
    `from ${CAU} where action_id = '${act(1)}';`;
  const recId = `(select id from ${CAU} where action_id = '${act(1)}')`;
  const pcu = (l: string, extra = "") => `select '${l} ' || (public.perform_coach_undo(${recId}${extra})->>'status');`;
  const withThread = (...s: string[]) => tx(seedUsers(USERS), usIns(1, {}), ins("coach_threads", "id, user_id, kind",
    `'${MSG}', '${A}', 'chat'`), ins("coach_messages", "id, user_id, thread_id, role, content, seq, tool_calls",
    `'${MSG}', '${A}', '${MSG}', 'assistant', 'ok', 1, ${sqlJson({ tasteChips: card })}`), ...s).split("\n");
  it.each([
    ["confirms only chips the card offered, on the caller's own message, and writes a taste_v1 record", () => {
      const out = withThread(cfC(1, [BT], [KR]), recSql, cfC(2, ["t:spicy_hot"], []),
        cfC(3, [BT], [], "p2"), cfC(4, [BT], [], "p1", act(77)));
      expect(out.find((l) => l.startsWith("{"))).toContain('"status": "applied"');
      expect(out).toContain("REC taste_v1 confirm_taste_chips open");
      expect(out.filter((l) => l.startsWith("{")).slice(1).map((l) => JSON.parse(l).status))
        .toEqual(["chip_not_proposed", "unknown_proposal", "unknown_proposal"]);
    }],
    ["perform_coach_undo undoes from the receipt and closes the record; local and legacy closes are refused", () => {
      const out = withThread(cfC(1, [BT], [KR]), asRole(A), pcu("UNDO"), pcu("AGAIN"), "reset role;", recSql,
        `select 'TASTE ' || (public.taste_chips_undo('${A}', '${act(1)}')->>'status');`,
        `select 'ROW ' || (diet_prefs->'taste'->>'dislikes') || ' ' || cuisines::text from ${US} where user_id = '${A}';`);
      expect(out).toEqual(expect.arrayContaining(["UNDO undone", "AGAIN already_undone", "TASTE already_undone", "ROW [] {}"]));
      expect(out.some((l) => /^REC taste_v1 confirm_taste_chips \d{4}-/.test(l))).toBe(true);
      for (const c of [`select public.perform_coach_undo(${recId}, true);`,
        `select ${RCU}('${act(1)}', 'confirm_taste_chips', '{}'::jsonb, null, null, true);`])
        expect(() => withThread(cfC(1, [BT], []), asRole(A), c)).toThrow(/undo_receipt_record/);
      expect(withThread(asRole(A), `select 'REC ' || (${RCU}('${act(5)}', 'confirm_taste_chips', '{}'::jsonb, null, ` +
        `null, false, '${MSG}', 0)->>'status');`)).toContain("REC kind_mismatch");
    }],
    ["the taste route's Undo closes the coach record too; another account cannot undo it", () => {
      const out = withThread(cfC(1, [SR], []), un(1), recSql, asRole(A), pcu("COACH"), "reset role;", asRole(B), pcu("B"));
      expect(out.some((l) => /^REC taste_v1 confirm_taste_chips \d{4}-/.test(l))).toBe(true);
      expect(out).toEqual(expect.arrayContaining(["COACH already_undone", "B not_found"]));
    }],
    ["the record's mode and kind are tied both ways", () => {
      for (const [k, md] of [["confirm_taste_chips", ""], ["log_water", ", 'taste_v1'"]])
        expect(() => withThread(ins(CAU, `user_id, action_id, kind, inverse${md ? ", record_mode" : ""}`,
          `'${A}', 'x', '${k}', '{}'${md}`))).toThrow(/coach_action_undos_taste_mode/);
    }],
    ["the record_coach_undo patch: up is a no-op when applied, down then up restores it byte for byte", () => {
      const def = `select md5(pg_get_functiondef('${RCU}(text,text,jsonb,bigint,uuid,boolean,uuid,integer)'::regprocedure));`;
      const [a, b, c, d] = txLines(/^[0-9a-f]{32}$/, def, MODE_UP.replace(/alter table[\s\S]*?not valid;\n/g, ""),
        def, MODE_DOWN, def, MODE_UP, def);
      expect([b, d, c]).toEqual([a, a, expect.not.stringMatching(`^${a}$`)]);
    }],
  ])("%s", (_n, fn) => fn());
});
const psqlAsync = (sql: string) => new Promise<string>((resolve, reject) => {
  const ch = spawn("psql", ["-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { env: { ...process.env, ...pgEnvFromUrl(process.env.SUPABASE_TEST_DB_URL ?? "") } });
  let [out, err] = ["", ""]; ch.stdout.on("data", (c) => { out += c; }); ch.stderr.on("data", (c) => { err += c; });
  ch.on("close", (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err))));
});
describe.skipIf(!HAS_DB)("two tabs at once", () => {
  const user = randomUUID();
  afterAll(() => { if (HAS_DB) runSql(`delete from auth.users where id = '${user}';`); });
  it("the second confirm waits for the first, sees its key as present, and Undo of the second leaves it", async () => {
    runSql(`${seedUsers([[user, `w5b2-race-${user}@meal-companion.test`]])} ${ins(US, US_COLS, `'${user}', now(), 1, '{}'`)}`);
    const first = psqlAsync(`begin; ${cf(1, [BT], [], user)} select pg_sleep(1.5); commit;`);
    await new Promise((r) => setTimeout(r, 400)); const started = Date.now();
    const second = JSON.parse(await psqlAsync(cf(2, [BT, SR], [], user))); expect(Date.now() - started).toBeGreaterThan(500);
    expect(JSON.parse((await first).split("\n").find((l) => l.startsWith("{")) ?? "{}").added).toEqual(dc([BT]));
    expect([second.added, second.present]).toEqual([dc([SR]), dc([BT])]); runSql(un(2, user));
    expect(runSql(`select diet_prefs->'taste'->>'dislikes' from ${US} where user_id = '${user}';`)).toBe('["t:bitter"]');
  }, 20_000);
});
