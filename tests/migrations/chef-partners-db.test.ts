/** Chef partners (20270129090000) on a throwaway Postgres: nobody is listed unchecked, nobody approves themselves. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";

const UP = "20270129090000_chef_partners.sql", DOWN = "supabase/migrations/down/20270129090000_chef_partners.down.sql";
const [CHEF, OTHER, REVIEWER, EATER] = ["a", "b", "c", "d"].map((c) => `${c.repeat(8)}-0000-4000-8000-00000000000${c}`);
const PRELUDE = `
do $$ begin create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
exception when duplicate_object then null; end $$;
create schema auth; create table auth.users (id uuid primary key); grant usage on schema auth to authenticated, service_role;
insert into auth.users values ${[CHEF, OTHER, REVIEWER, EATER].map((u) => `('${u}')`).join(", ")};`;
type Json = Record<string, unknown>;
const lit = (v: unknown) => `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
const LISTING = { name: "Test Kitchen", service: "home", city: "Austin", state: "TX", contact: { kind: "email", value: "chef@example.test" } };
const DETAILS = { legalName: "Test Person", phone: "555-0100" };
const paper = (kind: string, over: Json = {}) => ({ kind, issuer: "Issuer", reference: "123", expiresOn: "2999-01-01", ...over });
const PAPERS = [paper("food_safety"), paper("insurance")];

describe.skipIf(!HAS_PG)("chef partners on Postgres", () => {
  let pg: TempPg;
  const run = (sql: string) => { const r = pg.sql(sql, { role: "service_role" }); return r.ok ? r.out : (/ERROR:\s+(.*)/.exec(r.err)?.[1] ?? r.err); };
  const save = (rev: number, over: { user?: string; listing?: Json; details?: Json; papers?: Json[]; submit?: boolean; terms?: string | null } = {}) => {
    const { user = CHEF, listing = LISTING, papers = PAPERS, submit = true, terms = "v1", details = DETAILS } = over;
    return run(`select social.chef_partner_save('${user}', ${rev}, ${lit(listing)}, ${lit(details)}, ${lit(papers)}, ${terms ? `'${terms}'` : "null"}, ${submit})`);
  };
  const idOf = (user = CHEF) => run(`select id from social.chef_partners where user_id = '${user}'`);
  const revOf = (user = CHEF) => Number(run(`select rev from social.chef_partners where user_id = '${user}'`));
  /** What a reviewer answers to: the row and every report about it. */
  const seenNow = () => Number(run(`select rev + reports from social.chef_partners where user_id = '${CHEF}'`));
  const act = (action: string, data: Json = {}, { by = REVIEWER, rev = seenNow() }: { by?: string; rev?: number } = {}) =>
    run(`select social.chef_partner_review('${by}', '${idOf()}', ${rev}, '${action}', ${lit(data)})`);
  type Page = { chefs: { id: string; live: Json; featured: string | null; checks: Json[] }[]; more: boolean; asked: { id: string; name: string }[]; applied: boolean };
  const page = (user = EATER, { states = "TX,NV", take = 50 } = {}) => JSON.parse(run(`select social.chef_partners_list('${user}', '{${states}}', ${take})`)) as Page;
  const shown = (states?: string) => page(EATER, { states }).chefs.map((c) => [c.live.name, c.featured].filter(Boolean).join(":")).join(",");
  type Seen = { id: string; rev: number; reports: number; listed: boolean; missing: string[]; checks: Json[]; open: { kind: string; detail: string }[] };
  const queue = (take = 50, also: string | null = null, by = REVIEWER) => JSON.parse(run(
    `select social.chef_partners_to_review('${by}', '{TX}', ${take}, ${also ? `'${also}'` : "null"})`)) as { chefs: Seen[]; more: boolean };
  /** Puts `n` listed chefs in with SQL, numbered from 1; a longer wait for a lower number. */
  const many = (n: number, columns = "") => pg.must(`insert into auth.users select ('00000000-0000-4000-9000-' || lpad(i::text, 12, '0'))::uuid from generate_series(1, ${n}) i on conflict do nothing;
    insert into social.chef_partners (id, user_id, status, listing, live, live_at, live_person, live_name, submitted_at${columns && `, ${columns.split("=")[0]}`})
      select u.id, u.id, 'approved', ${lit(LISTING)}, ${lit(LISTING)} || jsonb_build_object('name', 'Chef ' || right(u.id::text, 3)::int), '2026-01-01', 'P', 'Chef ' || right(u.id::text, 3)::int,
        '2026-01-01'::timestamptz + right(u.id::text, 6)::int * interval '1 hour'${columns && `, ${columns.split("=")[1]}`} from auth.users u where u.id::text like '00000000-0000-4000-9000-%' and right(u.id::text, 6)::int <= ${n};
    insert into social.chef_partner_checks (partner_id, kind, state, person, expires_on, issuer, reference, checked_by, checked_at)
      select c.id, k, 'verified', 'P', '2999-01-01', 'I', 'R', c.id, now() from social.chef_partners c, unnest(array['identity', 'food_safety', 'insurance', 'background', 'tasting']) k where c.live_person = 'P'`);
  const verifyAll = (kinds = ["identity", "food_safety", "insurance", "background", "tasting"]) => {
    for (const kind of kinds) expect(act("verify", { kind, ...(kind === "background" ? { expiresOn: "2999-01-01" } : {}) })).toMatch(/^\d+$/);
  };
  const list = () => { save(0); verifyAll(); expect(act("approve")).toMatch(/^\d+$/); expect(shown()).toBe("Test Kitchen"); };
  const report = (user: string, kind = "illness", words = "words") => run(`select social.chef_partner_report('${user}', '${idOf()}', '${kind}', '${words}')`);
  const contact = (user: string, states = "TX") => run(`select social.chef_partner_contact('${user}', '${idOf()}', '{${states}}')`);
  const open = () => run("select string_agg(kind || ' ' || detail, ', ' order by created_at, id) from social.chef_reports where closed_at is null");

  beforeAll(() => { pg = startTempPg("chef-partners-", { prelude: PRELUDE, files: [UP, UP] }); });
  afterAll(() => pg?.stop());
  beforeEach(() => pg.must("truncate social.chef_partners cascade"));

  it("lists a chef only after every check, one approval and no earlier", () => {
    expect(save(0)).toBe("2");
    expect([act("approve"), shown()]).toEqual(["chef_unchecked", ""]);
    verifyAll(["identity", "food_safety", "insurance", "tasting"]);
    expect(act("approve"), "the background check is missing").toBe("chef_unchecked");
    verifyAll(["background"]);
    expect(shown(), "checked, not approved").toBe("");
    act("approve");
    expect(shown()).toBe("Test Kitchen");
    const { chefs: [{ checks }], ...rest } = page();
    expect(checks.map((c) => [c.kind, c.expiresOn])).toEqual([["background", "2999-01-01"],
      ["food_safety", "2999-01-01"], ["identity", null], ["insurance", "2999-01-01"], ["tasting", null]]);
    expect(rest).toEqual({ more: false, asked: [], applied: false });
    expect(JSON.stringify(page()), "no contact, number, issuer or legal name").not.toMatch(/example\.test|\b123\b|Issuer|Test Person/);
    expect(page(CHEF)).toMatchObject({ chefs: [{ mine: true }], applied: true });
    expect(act("approve"), "nothing waits").toBe("chef_not_waiting");
  });
  it("asks for the kitchen permit when the chef delivers, and lists no unknown kind of service", () => {
    const listing = { ...LISTING, service: "delivery" };
    expect(save(0, { listing })).toBe("chef_papers");
    expect(save(0, { listing, papers: [...PAPERS, paper("kitchen")] })).toBe("2");
    verifyAll(["identity", "food_safety", "insurance", "tasting"]);
    expect(act("approve")).toBe("chef_unchecked");
    act("verify", { kind: "kitchen" }); act("approve");
    expect(shown()).toBe("Test Kitchen");
    pg.must(`update social.chef_partners set live = live || '{"service": "drone"}'`);
    expect(shown()).toBe("");
  });
  it("lets nobody review themselves, and refuses an answer to an older screen", () => {
    save(0);
    expect(act("verify", { kind: "identity" }, { by: CHEF })).toBe("chef_own");
    save(2, { listing: { ...LISTING, name: "New name" } });
    expect(act("changes", { note: "x" }, { rev: 2 })).toBe("chef_changed");
    expect([save(2), save(1), save(0)], "an old screen of the chef").toEqual(["chef_changed", "chef_changed", "chef_changed"]);
  });
  it("never lists the approved words on checks that were done for somebody else", () => {
    for (const service of ["home", "delivery"]) {
      pg.must("truncate social.chef_partners cascade");
      const listing = { ...LISTING, service }, papers = service === "home" ? PAPERS : [...PAPERS, paper("kitchen")];
      const kinds = ["identity", "tasting", "food_safety", "insurance", service === "home" ? "background" : "kitchen"];
      save(0, { listing, papers }); verifyAll(kinds); act("approve"); expect(shown(), service).toBe("Test Kitchen");
      save(revOf(), { listing: { ...listing, name: "New Kitchen" }, papers, details: { ...DETAILS, legalName: "Somebody Else" } });
      expect([act("approve"), shown(), queue().chefs[0].missing.toSorted()], "sent, not checked").toEqual(["chef_unchecked", "Test Kitchen", kinds.toSorted()]);
      for (const kind of kinds) { verifyAll([kind]); expect(shown(), `${service}: ${kind} is about the new person`).toBe(""); }
      act("approve"); expect(shown()).toBe("New Kitchen");
    }
  });
  it("keeps a chef listed when a new person or place is refused, and counts a kitchen permit in its own state only", () => {
    const listing = { ...LISTING, service: "delivery" }, papers = [...PAPERS, paper("kitchen")];
    save(0, { listing, papers }); verifyAll(["identity", "tasting", "food_safety", "insurance", "kitchen"]); act("approve");
    save(revOf(), { listing, papers, details: { ...DETAILS, legalName: "Somebody Else" } });
    act("refuse", { kind: "identity" }); act("refuse", { kind: "insurance" }); act("refuse", { kind: "insurance" });
    expect(shown(), "the checks of the approved person stand").toBe("Test Kitchen");
    save(revOf(), { listing: { ...listing, state: "NV" }, papers });
    expect([queue().chefs[0].missing, shown()]).toEqual([["kitchen"], "Test Kitchen"]);
    verifyAll(["kitchen", "insurance"]);
    expect([shown(), act("approve"), shown("NV")], "a permit for Nevada holds up no listing in Texas").toEqual(["", expect.stringMatching(/^\d+$/), "Test Kitchen"]);
  });
  it("asks no background check of a chef who stopped cooking at homes", () => {
    list();
    save(revOf(), { listing: { ...LISTING, service: "delivery" }, papers: [...PAPERS, paper("kitchen")] });
    pg.must("update social.chef_partner_checks set expires_on = '2020-01-01' where kind = 'background'");
    verifyAll(["kitchen"]);
    expect(act("approve")).toMatch(/^\d+$/);
    expect(shown()).toBe("Test Kitchen");
  });
  it("checks no paper off that has run out while it waited", () => {
    save(0); pg.must("update social.chef_partner_checks set expires_on = '2020-01-01' where kind = 'insurance'");
    expect([act("verify", { kind: "insurance" }), act("verify", { kind: "kitchen" })]).toEqual(["chef_expired", "chef_no_paper"]);
  });
  it("shows and hands out nobody in a state that is not open", () => {
    list();
    expect([shown("NV"), shown(""), contact(EATER, "NV"), contact(EATER, "")]).toEqual(["", "", "chef_not_found", "chef_not_found"]);
    expect([JSON.parse(run(`select social.chef_partners_list('${EATER}', null, 50)`)).chefs, run("select count(*) from social.chef_leads")]).toEqual([[], "0"]);
  });
  it("takes a chef off the list on the day after a paper ends, and holds a new paper next to the old one", () => {
    list();
    pg.must("update social.chef_partner_checks set expires_on = (now() at time zone 'utc')::date where kind = 'insurance'");
    expect(shown(), "the last day still counts").toBe("Test Kitchen");
    pg.must("update social.chef_partner_checks set expires_on = expires_on - 1 where kind = 'insurance'");
    expect(shown()).toBe("");
    pg.must("update social.chef_partner_checks set expires_on = '2999-01-01' where kind = 'insurance'");
    const renewed = [PAPERS[0], paper("insurance", { reference: "456" })];
    expect(save(revOf(), { papers: renewed })).toMatch(/^\d+$/);
    expect(shown(), "listed on the old paper").toBe("Test Kitchen");
    expect(run("select string_agg(state || reference, ',' order by state) from social.chef_partner_checks where kind = 'insurance'")).toBe("given456,verified123");
    save(revOf());
    const insurance = () => run("select string_agg(state || reference, ',' order by state) from social.chef_partner_checks where kind = 'insurance'");
    expect(insurance(), "the chef went back to the checked paper").toBe("verified123");
    save(revOf(), { papers: renewed });
    expect(act("approve"), "the new paper waits for its own answer").toBe("chef_unchecked");
    act("refuse", { kind: "insurance" });
    expect([shown(), insurance()], "a refused renewal leaves the old paper").toEqual(["Test Kitchen", "refused456,verified123"]);
    save(revOf(), { papers: renewed }); act("verify", { kind: "insurance" });
    expect([shown(), insurance()], "refused by mistake").toEqual(["Test Kitchen", "verified456"]);
    save(revOf()); act("refuse", { kind: "insurance" }); act("refuse", { kind: "insurance" });
    expect([shown(), insurance()], "the old paper was false too, and the newer one can still be checked").toEqual(["", "refused123"]);
  });
  it("shows the reviewed words until the new ones are approved", () => {
    list();
    save(revOf(), { listing: { ...LISTING, name: "Cheaper Kitchen" } });
    expect(shown()).toBe("Test Kitchen");
    act("approve");
    expect(shown()).toBe("Cheaper Kitchen");
  });
  it("sends an application only with the terms and papers that still count", () => {
    expect(save(0, { terms: null })).toBe("chef_terms");
    expect(save(0, { papers: [PAPERS[0]] })).toBe("chef_papers");
    expect(save(0, { papers: [PAPERS[0], paper("insurance", { expiresOn: "2020-01-01" })] })).toBe("chef_papers");
    expect(save(0, { papers: [], submit: false, terms: null }), "a draft needs neither").toBe("2");
    expect(save(2, { papers: [...PAPERS, paper("tasting")] }), "a chef cannot send a check of ours").toBe("chef_invalid");
    expect(save(2)).toBe("3");
    act("refuse", { kind: "insurance" });
    expect(save(4), "the same refused paper").toBe("chef_papers");
    expect(save(4, { papers: [PAPERS[0], paper("insurance", { reference: "9" })] })).toBe("5");
  });
  it("takes a refused paper again once the chef corrected the name or the state it was refused for", () => {
    const listing = { ...LISTING, service: "delivery", state: "NV" }, papers = [...PAPERS, paper("kitchen")];
    const waits = () => run("select string_agg(kind || ' ' || state, ',' order by kind) from social.chef_partner_checks");
    save(0, { listing, papers, details: { ...DETAILS, legalName: "Tset Person" } });
    for (const kind of ["insurance", "kitchen", "identity"]) act("refuse", { kind });
    act("changes", { note: "Is this your name?" });
    expect(save(revOf(), { listing: { ...LISTING, service: "delivery" }, papers }), "the name and the state are corrected").toMatch(/^\d+$/);
    expect(waits()).toBe("food_safety given,identity refused,insurance given,kitchen given");
    expect(queue().chefs[0].checks.filter((c) => !c.fits).map((c) => c.kind), "a no for another name says nothing here").toEqual(["identity"]);
    act("refuse", { kind: "kitchen" });
    expect(save(revOf(), { listing: { ...LISTING, service: "delivery" }, papers }), "refused for this name and state").toBe("chef_papers");
  });
  it("leaves no refusal behind when a chef takes a new name back", () => {
    list(); save(revOf(), { details: { ...DETAILS, legalName: "Somebody Else" } });
    act("refuse", { kind: "identity" }); act("refuse", { kind: "insurance" });
    save(revOf()); expect(act("approve")).toMatch(/^\d+$/);
    const { checks, listed, missing } = queue().chefs[0];
    expect([checks.filter((c) => c.state !== "verified").map((c) => [c.kind, c.fits]), listed, missing]).toEqual([[["identity", false]], true, []]);
  });
  it("needs an end date for a check that can run out, and words for a no", () => {
    save(0);
    expect(act("verify", { kind: "background" })).toContain("chef_partner_checks_ends");
    expect([act("changes"), act("decline")]).toEqual(["chef_note", "chef_note"]);
    const note = () => run("select note from social.chef_partners");
    act("changes", { note: "Send the new certificate" });
    save(revOf(), { submit: false }); expect(note(), "still open in a draft").toBe("Send the new certificate");
    save(revOf()); expect(note(), "answered").toBe("");
    act("decline", { note: "Not now" });
    expect(save(revOf())).toBe("chef_declined");
    expect([act("changes", { note: "New photo" }), act("hold", { note: "x" }), act("reopen")], "a no is not undone in passing").toEqual(["chef_declined", "chef_not_live", "chef_note"]);
    act("reopen", { note: "Try again" }); expect(note()).toBe("Try again");
    expect(act("reopen", { note: "Twice" })).toBe("chef_declined");
    expect(save(revOf()), "only a reviewer opens it again").toMatch(/^\d+$/);
  });
  it("features only a listed chef, says how, and forgets it with a no", () => {
    save(0);
    expect(act("feature", { as: "paid", why: "Pays for this spot" })).toBe("chef_not_live");
    verifyAll(); act("approve"); act("feature", { as: "paid", why: "Pays for this spot" });
    expect(shown()).toBe("Test Kitchen:paid");
    expect(act("feature", { as: "pick" }), "no reason").toContain("chef_partners_featured");
    expect(act("feature", { as: "best", why: "x" })).toContain("violates check constraint");
    act("feature"); expect(shown()).toBe("Test Kitchen");
    act("feature", { as: "pick", why: "We ate there" });
    act("decline", { note: "Closed" });
    expect([shown(), run("select featured is null and live is null from social.chef_partners")]).toEqual(["", "t"]);
  });
  it("gives the contact of a listed chef only, and counts a person once a day", () => {
    save(0);
    expect(contact(EATER)).toBe("chef_not_found");
    verifyAll(); act("approve");
    expect(JSON.parse(contact(EATER))).toEqual(LISTING.contact);
    contact(EATER); contact(CHEF);
    expect(run("select count(*) from social.chef_leads")).toBe("1");
    run(`select social.chef_partner_away('${CHEF}', true)`);
    expect([shown(), contact(EATER)]).toEqual(["", "chef_not_found"]);
    run(`select social.chef_partner_away('${CHEF}', false)`);
    expect(shown()).toBe("Test Kitchen");
  });
  it("takes a chef off at once when a customer reports illness, and only once for one person", () => {
    list();
    expect([report(OTHER), shown()], "never asked for the contact").toEqual(["f", "Test Kitchen"]);
    contact(EATER);
    expect([report(EATER, "other"), shown()]).toEqual(["f", "Test Kitchen"]);
    expect([report(EATER), shown()]).toEqual(["t", ""]);
    expect([report(EATER, "illness", "more"), run("select count(*) from social.chef_reports")]).toEqual(["f", "4"]);
    expect(open(), "no words are lost").toBe("illness words, other words, illness words, illness more");
    run(`select social.chef_partner_away('${CHEF}', false)`);
    expect(shown(), "the chef cannot end a hold").toBe("");
    act("release");
    expect([shown(), run("select count(*) from social.chef_reports where closed_at is null")]).toEqual(["Test Kitchen", "0"]);
    expect([report(EATER), shown()], "reaches the reviewer, holds nothing").toEqual(["f", "Test Kitchen"]);
    expect(report(CHEF)).toBe("chef_not_found");
    contact(OTHER); run(`select social.chef_partner_away('${CHEF}', true)`);
    expect(report(OTHER, "safety"), "a chef on a break can be reported").toBe("t");
    expect(run("select count(*) from social.chef_partner_events where actor = '" + EATER + "'"), "no name in the log").toBe("0");
  });
  it("closes no report that the reviewer has not seen", () => {
    list(); contact(EATER); contact(OTHER); report(EATER);
    const seen = seenNow();
    expect(report(OTHER, "allergy"), "already off the list").toBe("f");
    expect([act("release", {}, { rev: seen }), shown(), open()]).toEqual(["chef_changed", "", "illness words, allergy words"]);
    act("release");
    expect([shown(), open()]).toEqual(["Test Kitchen", ""]);
    expect([report(OTHER, "allergy"), shown()], "this person never took the chef off before").toEqual(["t", ""]);
  });
  it("keeps every report whole, however many one person sends", () => {
    list(); contact(EATER);
    for (let i = 0; i < 12; i += 1) report(EATER, "illness", `${i} ${"x".repeat(900)}`);
    const { open: words, reports } = queue().chefs[0];
    expect([words.map((w) => w.detail.split(" ")[0]).join(), words.every((w) => w.detail.length > 900), reports]).toEqual(["0,1,2,3,4,5,6,7,8,9,10,11", true, 12]);
  });
  it("counts no report for the reviewer without showing its words", async () => {
    list(); contact(EATER);
    // Reports come in from another connection while reviewers read the page again and again.
    const later = (sql: string) => new Promise<string>((done) => {
      const psql = pg.spawnPsql(sql); let out = ""; psql.stdout.on("data", (d) => { out += String(d); }); psql.on("close", () => done(out));
    });
    const [, ...pages] = await Promise.all([
      later(`do $$ begin for i in 1..60 loop perform social.chef_partner_report('${EATER}', '${idOf()}', 'other', 'w'); commit; perform pg_sleep(0.005); end loop; end $$`),
      ...Array.from({ length: 30 }, () => later(`select social.chef_partners_to_review('${REVIEWER}', '{TX}', 50, null)`))]);
    for (const out of pages) { const [c] = (JSON.parse(out) as { chefs: Seen[] }).chefs; expect(c.open.length).toBe(c.reports); }
    expect(queue().chefs[0].open).toHaveLength(60);
  });
  it("puts who got hurt first, however many pauses are older, and shows the rest on a longer page", () => {
    list(); many(120, "held='reviewer'"); contact(EATER);
    const id = idOf(), first = () => queue(50).chefs[0];
    save(revOf()); expect([first().id, queue(50).more], "waits for an answer").toEqual([id, true]);
    pg.must("update social.chef_partners set held = null where live_name = 'Chef 7'");
    run(`select social.chef_partner_report('${OTHER}', '00000000-0000-4000-9000-000000000007', 'other', 'late')`); report(EATER);
    expect(queue(2).chefs.map((c) => c.open[0].kind)).toEqual(["illness", "other"]);
    act("release");
    const all = queue(200);
    expect([all.chefs.length, all.more, new Set(all.chefs.map((c) => c.id)).size]).toEqual([121, false, 121]);
    expect(queue(50).chefs.map((c) => c.id), "a longer page starts with the shorter one").toEqual(all.chefs.slice(0, 50).map((c) => c.id));
    const last = all.chefs[120].id;
    expect(queue(50, last).chefs.map((c) => c.id), "the open one stays").toEqual([...all.chefs.slice(0, 50).map((c) => c.id), last]);
  });
  it("gives a reviewer nothing about reports on their own row, not even from its place", () => {
    list(); many(3); contact(EATER); report(EATER);
    pg.must("update social.chef_partners set submitted_at = '2020-01-01' where user_id = '" + CHEF + "'");
    const at = (by: string) => queue(50, null, by).chefs.findIndex((c) => c.id === idOf());
    expect([at(REVIEWER), at(CHEF), queue(50, null, CHEF).chefs[at(CHEF)].open]).toEqual([0, 0, []]);
    run(`select social.chef_partner_report('${OTHER}', '00000000-0000-4000-9000-000000000002', 'other', 'late')`);
    expect([at(REVIEWER), at(CHEF)], "a pause goes after another chef's report").toEqual([0, 1]);
  });
  it("lists every chef on a longer page, and every chef a person asked, however often", () => {
    list(); many(230);
    const small = page(EATER, { take: 100 }), all = page(EATER, { take: 300 });
    expect([small.chefs.length, small.more, all.chefs.length, all.more]).toEqual([100, true, 231, false]);
    expect(small.chefs.map((c) => c.id)).toEqual(all.chefs.slice(0, 100).map((c) => c.id));
    pg.must(`insert into social.chef_leads select '${EATER}', c.id, '2026-01-01'::date + d from social.chef_partners c, generate_series(0, 2) d where c.live_name like 'Chef%'`);
    expect(page(EATER, { take: 100 }).asked, "listed, only not on this page").toEqual([]);
    pg.must("update social.chef_partners set away = true where live_name like 'Chef%'");
    const { asked } = page();
    expect([asked.length, new Set(asked.map((a) => a.id)).size]).toEqual([230, 230]);
  });
  it("tells a chef how many people asked in 30 days, and never who", () => {
    list(); contact(EATER); contact(OTHER);
    pg.must(`insert into social.chef_leads select '${EATER}', id, current_date - 1 from social.chef_partners; insert into social.chef_leads select '${REVIEWER}', id, current_date - 40 from social.chef_partners`);
    const mine = run(`select social.chef_partner_mine('${CHEF}', '{TX}')`);
    expect(JSON.parse(mine)).toMatchObject({ leads: 2, listed: true, missing: [] });
    expect(mine).not.toMatch(new RegExp([EATER, OTHER].join("|")));
    expect(run(`select social.chef_partner_mine('${EATER}', '{TX}')`)).toBe("");
  });
  it("does not stop a chef who is typing when somebody reports them", () => {
    list(); contact(EATER); const typed = revOf();
    report(OTHER, "other"); report(EATER);
    expect(save(typed, { listing: { ...LISTING, about: "New words" } })).toBe(String(typed + 1));
  });
  it("still takes a report about a declined chef from a person who asked for the contact, and from nobody else", () => {
    list(); contact(EATER); save(revOf(), { listing: { ...LISTING, name: "Not looked at yet" } }); act("decline", { note: "No." });
    expect([report(EATER), report(OTHER), open()]).toEqual(["f", "chef_not_found", "illness words"]);
    expect(run("select live_name || '/' || coalesce(held, '') from social.chef_partners"), "the approved name, and nothing to pause").toBe("Test Kitchen/");
  });
  it("still takes a chef off for a person whose harmless report was closed", () => {
    list(); contact(EATER); report(EATER, "other"); act("release");
    expect([report(EATER), shown()]).toEqual(["t", ""]);
  });
  it("keeps the words for the chef apart from the words about a pause", () => {
    list(); contact(EATER);
    const words = () => run("select note || '/' || held_why || '/' || coalesce(held, '') from social.chef_partners");
    act("changes", { note: "New photo" }); act("hold", { note: "We check something" });
    expect(words()).toBe("New photo/We check something/reviewer");
    act("release"); expect(words()).toBe("New photo//");
    report(EATER); act("decline", { note: "The permit was false" });
    expect([words(), open()]).toEqual(["The permit was false//", ""]);
  });
  it("is closed to signed-in people and visitors", () => {
    list();
    const tables = ["chef_partners", "chef_partner_checks", "chef_partner_events", "chef_leads", "chef_reports"];
    for (const o of [{ user: CHEF }, { role: "anon" }]) {
      for (const t of tables) expect(pg.sql(`select * from social.${t}`, o).err, t).toContain("permission denied");
      for (const f of [`chef_partners_list('${CHEF}', '{TX}', 9)`, `chef_partner_away('${CHEF}', true)`, `chef_partner_missing('${CHEF}', 'home', 'x', 'TX')`, "chef_partner_needs('home')",
        `chef_partner_mine('${CHEF}', '{TX}')`, `chef_partners_to_review('${CHEF}', '{TX}', 9, null)`,
        `chef_partner_review('${CHEF}', '${CHEF}', 1, 'approve', '{}')`, `chef_partner_contact('${CHEF}', '${CHEF}', '{TX}')`,
        `chef_partner_release('${CHEF}', '${CHEF}')`])
        expect(pg.sql(`select social.${f}`, o).err, f).toContain("permission denied");
    }
  });
  it("gives nobody but the server a right on any table, and binds the owner to the row rules too", () => {
    const names = ["chef_partners", "chef_partner_checks", "chef_partner_events", "chef_leads", "chef_reports"].map((t) => `'social.${t}'`).join();
    expect(pg.must(`select count(*) from unnest(array[${names}]) t, unnest(array['anon', 'authenticated']) r,
      unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p where has_table_privilege(r, t, p)`)).toBe("0");
    expect(pg.must(`select count(*) from pg_class where oid::regclass::text in (${names}) and relrowsecurity and relforcerowsecurity`)).toBe("5");
    expect(pg.must(`select count(*) from pg_policies where schemaname = 'social'`)).toBe("0");
  });
  it("takes a person's questions and reports along when they delete the account, and keeps the pause", () => {
    list(); contact(EATER); contact(OTHER); report(EATER); report(OTHER, "other");
    pg.must(`delete from auth.users where id = '${EATER}'; insert into auth.users values ('${EATER}')`);
    expect([run("select string_agg(user_id::text, ',') from social.chef_leads"), run("select string_agg(user_id::text, ',') from social.chef_reports")]).toEqual([OTHER, OTHER]);
    expect([shown(), run("select held from social.chef_partners")], "a reviewer still decides").toEqual(["", "report"]);
  });
  it("goes with the account, and goes away whole", () => {
    list(); contact(EATER); report(EATER);
    pg.must(`delete from auth.users where id = '${CHEF}'; insert into auth.users values ('${CHEF}')`);
    expect(run("select (select count(*) from social.chef_partner_checks) + (select count(*) from social.chef_leads) + (select count(*) from social.chef_reports)")).toBe("0");
    pg.mustApply(DOWN);
    expect(pg.must("select count(*) from pg_proc where proname like 'chef%'")).toBe("0");
    expect(pg.must("select count(*) from pg_class where relname like 'chef%'")).toBe("0");
    pg.mustApply(UP);
  });
});
