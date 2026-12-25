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
  const shown = (states = "TX,NV") => run(`select string_agg(live->>'name' || coalesce(':' || featured, ''), ',') from social.chef_partners_shown('{${states}}')`);
  const verifyAll = (kinds = ["identity", "food_safety", "insurance", "background", "tasting"]) => {
    for (const kind of kinds) expect(act("verify", { kind, ...(kind === "background" ? { expiresOn: "2999-01-01" } : {}) })).toMatch(/^\d+$/);
  };
  const list = () => { save(0); verifyAll(); expect(act("approve")).toMatch(/^\d+$/); expect(shown()).toBe("Test Kitchen"); };
  const report = (user: string, kind = "illness", words = "words") => run(`select social.chef_partner_report('${user}', '${idOf()}', '${kind}', '${words}')`);
  const contact = (user: string, states = "TX") => run(`select social.chef_partner_contact('${user}', '${idOf()}', '{${states}}')`);
  const open = () => run("select string_agg(kind || ' ' || detail, ', ' order by created_at) from social.chef_reports where closed_at is null");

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
    expect(run("select live ? 'contact' from social.chef_partners_shown('{TX,NV}')"), "the list holds no contact").toBe("f");
    const checks = run("select checks from social.chef_partners_shown('{TX,NV}')");
    expect(JSON.parse(checks).map((c: Json) => [c.kind, c.expiresOn])).toEqual([["background", "2999-01-01"],
      ["food_safety", "2999-01-01"], ["identity", null], ["insurance", "2999-01-01"], ["tasting", null]]);
    expect(checks, "no number and no issuer").not.toMatch(/123|Issuer/);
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
  it("checks a person again who sends another legal name", () => {
    list();
    save(revOf(), { details: { ...DETAILS, legalName: "Somebody Else" } });
    expect([act("approve"), shown()], "the approved words stay").toEqual(["chef_other_name", "Test Kitchen"]);
    verifyAll(["identity"]);
    expect(shown(), "one person's ID next to another person's background check").toBe("");
    verifyAll(["background"]);
    expect(shown()).toBe("Test Kitchen");
    expect(act("approve")).toMatch(/^\d+$/);
  });
  it("asks no background check of a chef who stopped cooking at homes", () => {
    list();
    save(revOf(), { listing: { ...LISTING, service: "delivery" }, papers: [...PAPERS, paper("kitchen")], details: { ...DETAILS, legalName: "Somebody Else" } });
    verifyAll(["identity", "kitchen"]);
    expect(act("approve")).toMatch(/^\d+$/);
    expect(shown()).toBe("Test Kitchen");
  });
  it("shows and hands out nobody in a state that is not open", () => {
    list();
    expect([shown("NV"), shown(""), contact(EATER, "NV"), contact(EATER, "")]).toEqual(["", "", "chef_not_found", "chef_not_found"]);
    expect([run("select count(*) from social.chef_partners_shown(null)"), run("select count(*) from social.chef_leads")]).toEqual(["0", "0"]);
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
    act("refuse", { kind: "insurance" });
    expect([shown(), insurance()], "a refused renewal leaves the old paper").toEqual(["Test Kitchen", "refused456,verified123"]);
    act("refuse", { kind: "insurance" });
    expect(shown(), "the old paper was false too").toBe("");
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
    act("changes", { note: "Try again" });
    expect(save(revOf())).toMatch(/^\d+$/);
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
    expect([report(EATER, "illness", "more"), run("select count(*) from social.chef_reports")]).toEqual(["f", "3"]);
    expect(open(), "no words are lost").toBe("illness words, other words, illness words\nmore");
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
  it("keeps the newest words when somebody writes a lot, more than once", () => {
    list(); contact(EATER);
    report(EATER, "illness", "x".repeat(1000)); report(EATER, "illness", "In hospital now");
    expect(open()).toMatch(/^illness x{1000}\nIn hospital now$/);
    for (let i = 0; i < 10; i += 1) report(EATER, "illness", "y".repeat(1000));
    expect(report(EATER, "illness", "the last words")).toBe("f");
    expect([open().length, open().endsWith("y\nthe last words")]).toEqual([10_008, true]);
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
      for (const f of [`chef_partners_shown('{TX}')`, `chef_partner_away('${CHEF}', true)`, `chef_partner_missing('${CHEF}', 'home')`,
        `chef_partner_review('${CHEF}', '${CHEF}', 1, 'approve', '{}')`, `chef_partner_contact('${CHEF}', '${CHEF}', '{TX}')`,
        `chef_partner_release('${CHEF}', '${CHEF}')`])
        expect(pg.sql(`select social.${f}`, o).err, f).toContain("permission denied");
    }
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
