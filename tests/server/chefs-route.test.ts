/** /api/chefs, /me and /review: the switch, who is a reviewer, what a body may hold, and what an answer never holds. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHEF_TERMS } from "@/lib/chefs/terms";
import { HttpError } from "@/lib/server/auth";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { expectJson, jsonReq, repeatUuid } from "./_helpers";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
/** `read` answers a query for many rows: it gets the table and the steps, such as ["eq", "status", "submitted"]. */
const db = vi.hoisted(() => ({ rpc: vi.fn(), row: vi.fn(), schema: vi.fn(), read: vi.fn<(table: string, steps: unknown[][]) => unknown[]>() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ schema: db.schema }) }));
const [{ requireUser }, chefs, me, review] = await Promise.all([import("@/lib/server/auth"), import("@/app/api/chefs/route"),
  import("@/app/api/chefs/me/route"), import("@/app/api/chefs/review/route")]);

const [USER, CHEF_ID, REVIEWER] = ["a", "b", "c"].map(repeatUuid);
const URL_ = "https://app.test/api/chefs";
const get = (path = "") => new Request(URL_ + path);
const post = (body: unknown, path = "") => jsonReq(URL_ + path, body);
const LISTING = { name: "Test Kitchen", service: "home", city: "Austin", state: "TX", about: "Rice bowls and stews, cooked for your week.",
  styles: ["batch"], weekFrom: 300, weekTo: 500, contact: { kind: "email", value: "chef@example.test" } };
const DRAFT = { rev: 0, listing: LISTING, details: { legalName: "Test Person", phone: "512 555 0100" },
  papers: [{ kind: "insurance", issuer: "Issuer", reference: "77", expiresOn: "2999-01-01" }] };
const signedIn = (userId: string) => vi.mocked(requireUser).mockResolvedValue({ userId, client: {} as never });
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetRateLimits(); signedIn(USER);
  vi.stubEnv("CHEF_PARTNERS_ENABLED", "1"); vi.stubEnv("CHEF_REVIEWER_USER_IDS", ` ${REVIEWER} `); vi.stubEnv("CHEF_STATES", "NV, TX");
  db.rpc.mockReset().mockResolvedValue({ data: [], error: null });
  db.row.mockReset().mockResolvedValue({ data: null, error: null });
  db.read.mockReset().mockReturnValue([]);
  db.schema.mockReset().mockImplementation((name: string) => {
    expect(name).toBe("social");
    return { rpc: db.rpc, from: (table: string) => {
      const steps: unknown[][] = [];
      const query: Record<string, unknown> = { maybeSingle: db.row, returns: async () => ({ data: db.read(table, steps), error: null }) };
      for (const step of ["select", "eq", "not", "is", "or", "order", "limit", "gte", "range"]) query[step] = (...args: unknown[]) => { steps.push([step, ...args]); return query; };
      return query;
    } };
  });
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const all = () => [chefs.GET(get()), chefs.POST(post({ action: "contact", id: CHEF_ID })), me.GET(get("/me")), me.POST(post({ action: "save", ...DRAFT }, "/me")),
  review.GET(get("/review")), review.POST(post({ action: "approve", id: CHEF_ID, rev: 1 }, "/review"))];

describe("who gets in", () => {
  it.each(["", "0", "true"])("answers 404 everywhere while the switch is %j, and reads nothing", async (value) => {
    vi.stubEnv("CHEF_PARTNERS_ENABLED", value); signedIn(REVIEWER);
    for (const res of await Promise.all(all())) expect(await expectJson(res, 404)).toMatchObject({ error: "chefs_unavailable" });
    expect(db.schema).not.toHaveBeenCalled();
  });
  it("asks for a sign-in before anything else", async () => {
    vi.mocked(requireUser).mockRejectedValue(new HttpError(401, "unauthorized", "Sign in to continue."));
    for (const res of await Promise.all(all())) expect(res.status).toBe(401);
    expect(db.schema).not.toHaveBeenCalled();
  });
  it.each([["someone else", REVIEWER], ["nobody", ""], ["a star", "*"]])("hides the review from a normal account when the list names %s", async (_, ids) => {
    vi.stubEnv("CHEF_REVIEWER_USER_IDS", ids);
    const [read, write] = all().slice(4);
    expect([(await read).status, (await write).status]).toEqual([404, 404]);
  });
  it("lets a reviewer in, and passes the reviewer's own id to the database", async () => {
    signedIn(REVIEWER);
    expect(await expectJson(await review.POST(post({ action: "unfeature", id: CHEF_ID, rev: 4 }, "/review")), 200)).toEqual({ chefs: [] });
    expect(db.rpc).toHaveBeenCalledWith("chef_partner_review", { p_reviewer: REVIEWER, p_partner_id: CHEF_ID, p_rev: 4, p_action: "feature", p_data: {} });
  });
});

describe("the list, the contact and a report", () => {
  const shown = { id: CHEF_ID, live: { ...LISTING, contact: undefined, extra: "unlisted field" }, featured: "paid", featured_why: "Sponsored spot",
    checks: [{ kind: "tasting", checkedOn: "2026-12-01", expiresOn: null }, { kind: "kitchen", checkedOn: "2026-12-01", expiresOn: "2027-01-01" }] };
  it("shows only the fields of a listing, and only the checks its kind of service needs", async () => {
    db.rpc.mockResolvedValue({ data: [{ ...shown, live: LISTING }], error: null });
    const res = await chefs.GET(get());
    const body = await expectJson(res, 200) as { chefs: Record<string, unknown>[] };
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(JSON.stringify(body)).not.toContain("chef@example.test");
    expect(body).toMatchObject({ asked: [], applied: false, reviewer: false });
    expect(body.chefs[0]).toMatchObject({ id: CHEF_ID, mine: false, name: "Test Kitchen", featured: { as: "paid", why: "Sponsored spot" } });
    expect((body.chefs[0].checks as { kind: string }[]).map((c) => c.kind)).toEqual(["tasting"]);
  });
  it.each([["NV, TX", ["NV", "TX"]], ["", [""]]])("asks the database for the open states only (%j)", async (open, states) => {
    vi.stubEnv("CHEF_STATES", open);
    await chefs.GET(get()); await chefs.POST(post({ action: "contact", id: CHEF_ID }));
    expect(db.rpc.mock.calls).toEqual([["chef_partners_shown", { p_states: states, p_partner_id: null }],
      ["chef_partner_contact", { p_user_id: USER, p_partner_id: CHEF_ID, p_states: states }]]);
  });
  it("names the chefs a person asked before who are off the list, so they can still be reported", async () => {
    const lead = (id: string, live_name: string | null) => ({ chef_partners: { id, live_name } });
    db.rpc.mockResolvedValue({ data: [shown], error: null });
    db.read.mockReturnValue([lead(CHEF_ID, LISTING.name), lead(REVIEWER, "Paused Kitchen"), lead(REVIEWER, "Paused Kitchen"), lead(USER, null)]);
    expect(await expectJson(await chefs.GET(get()), 200)).toMatchObject({ asked: [{ id: REVIEWER, name: "Paused Kitchen" }] });
    expect(db.read.mock.calls[0]).toEqual(["chef_leads", expect.arrayContaining([["eq", "user_id", USER]])]);
  });
  it("hands out 20 contacts a day and no more", async () => {
    db.rpc.mockResolvedValue({ data: LISTING.contact, error: null });
    for (let i = 0; i < 20; i += 1) expect((await chefs.POST(post({ action: "contact", id: CHEF_ID }))).status).toBe(200);
    expect((await chefs.POST(post({ action: "contact", id: CHEF_ID }))).status).toBe(429);
    expect(db.rpc).toHaveBeenCalledTimes(20);
  });
  it("logs a report without the person or the words", async () => {
    db.rpc.mockResolvedValue({ data: true, error: null });
    expect(await expectJson(await chefs.POST(post({ action: "report", id: CHEF_ID, kind: "illness", detail: "secret words" })), 201)).toEqual({ ok: true });
    expect(db.rpc).toHaveBeenCalledWith("chef_partner_report", { p_user_id: USER, p_partner_id: CHEF_ID, p_kind: "illness", p_detail: "secret words" });
    expect(warn.mock.calls).toEqual([["[chef-report]", JSON.stringify({ chef: CHEF_ID, kind: "illness", held: true })]]);
  });
  it("says a gone chef in words, and a missing table as not available", async () => {
    db.rpc.mockResolvedValueOnce({ data: null, error: { code: "P0001", message: "chef_not_found" } });
    expect(await expectJson(await chefs.POST(post({ action: "contact", id: CHEF_ID })), 404)).toEqual({ error: "chef_not_found", message: "This chef is not listed right now." });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "no function" } });
    expect(await expectJson(await chefs.GET(get()), 503)).toMatchObject({ error: "unavailable" });
  });
});

describe("the review", () => {
  const row = (id: string, more: object = {}) => ({ id, user_id: USER, status: "approved", listing: LISTING, details: DRAFT.details, live: LISTING, away: false, held: null,
    held_why: "", featured: null, featured_why: null, note: "", submitted_at: "2026-12-01T00:00:00Z", rev: 3, reports: 0, chef_partner_checks: [], ...more });
  const report = { partner_id: CHEF_ID, kind: "illness", detail: "Call me at 512 555 0199", created_at: "2026-12-20T00:00:00Z" };
  type Shown = { chefs: { id: string; rev: number; heldBy: string | null; reports: object[]; missing: string[] }[] };
  const read = async () => (await expectJson(await review.GET(get("/review")), 200)) as Shown;
  beforeEach(() => { signedIn(REVIEWER); });
  it("reads what waits on its own, so a hundred newer applications crowd out no report and no application", async () => {
    const newer = Array.from({ length: 100 }, (_, i) => row(`newer-${i}`, { status: "declined", live: null }));
    db.read.mockImplementation((table, steps) => {
      if (table === "chef_reports") return [report];
      if (steps.some(([s, by]) => s === "or" && by === `held.not.is.null,id.in.(${CHEF_ID})`)) return [row(CHEF_ID)];
      return steps.some(([s, column]) => s === "eq" && column === "status") ? [row("waits", { status: "submitted" })] : newer;
    });
    const { chefs: all } = await read();
    expect([all.length, all[0], all[1].id]).toEqual([102, expect.objectContaining({ id: CHEF_ID, reports: [{ kind: "illness", detail: report.detail, at: report.created_at }] }), "waits"]);
  });
  it("shows every report of a chef on the page, however many there are, and puts who got hurt first", async () => {
    const many = Array.from({ length: 1500 }, (_, i) => ({ ...report, partner_id: `other-${i % 120}`, kind: "other", detail: String(i) }));
    db.read.mockImplementation((table, steps) => {
      if (table === "chef_reports") { const [, from, to] = steps.find(([s]) => s === "range") as [string, number, number]; return [...many, report].slice(from, to + 1); }
      const ids = steps.flatMap(([s, by]) => (s === "or" ? /in\.\((.*)\)/.exec(String(by))![1].split(",") : []));
      return ids.map((id) => row(id));
    });
    const { chefs: all } = await read(), of = (id: string) => all.find((c) => c.id === id)?.reports.length;
    expect([all.length, of(CHEF_ID), of("other-0")]).toEqual([100, 1, 13]);
  });
  it("answers to the row and its reports, so a report nobody read yet makes the screen out of date", async () => {
    db.read.mockImplementation((table) => (table === "chef_reports" ? [report] : [row(CHEF_ID, { rev: 3, reports: 2 })]));
    expect((await read()).chefs[0]).toMatchObject({ rev: 5 });
  });
  it("keeps the reports about a reviewer's own listing from that reviewer", async () => {
    db.read.mockImplementation((table) => (table === "chef_reports" ? [report] : [row(CHEF_ID, { user_id: REVIEWER, held: "report", rev: 3, reports: 2 })]));
    const text = JSON.stringify(await read());
    expect([text.includes("0199"), text.includes('"heldBy":"reviewer"'), text.includes('"rev":3')]).toEqual([false, true, true]);
  });
  it("counts a background check only next to an ID with the same name", async () => {
    const check = (kind: string, reference: string) => ({ kind, state: "verified", issuer: null, reference, expires_on: null });
    const missing = async (name: string) => {
      db.read.mockImplementation((table) => (table === "chef_reports" ? [] : [row(CHEF_ID, { chef_partner_checks: [check("identity", "Test Person"), check("background", name)] })]));
      return (await read()).chefs[0].missing;
    };
    expect([(await missing("Test Person")).includes("background"), (await missing("Somebody Else")).includes("background")]).toEqual([false, true]);
  });
  it.each(["pick", "paid"])("refuses an allergy promise on a featured card too (%s)", async (as) => {
    const body = { action: "feature", id: CHEF_ID, rev: 3, as, why: "100% gluten-free and so good" };
    expect(await expectJson(await review.POST(post(body, "/review")), 400)).toMatchObject({ error: "chef_words" });
    expect(db.rpc).not.toHaveBeenCalled();
  });
});

describe("a chef's own row", () => {
  it("counts people who asked, not days, and tells a paused chef what to change apart from why it is paused", async () => {
    db.row.mockResolvedValue({ data: { id: CHEF_ID, user_id: USER, status: "changes", listing: LISTING, details: DRAFT.details, live: LISTING, away: false, held: "report", held_why: "",
      featured: null, featured_why: null, note: "Send a newer certificate", submitted_at: null, rev: 3, reports: 1, chef_partner_checks: [] }, error: null });
    db.read.mockReturnValue([{ user_id: REVIEWER }, { user_id: REVIEWER }, { user_id: USER }]);
    const res = await expectJson(await me.GET(get("/me")), 200);
    expect(res).toMatchObject({ leads: 2, chef: { rev: 3, held: true, heldWhy: "", note: "Send a newer certificate" } });
    expect(JSON.stringify(res)).not.toContain(REVIEWER);
  });
  it("saves a draft and sends an application as the signed-in person", async () => {
    db.rpc.mockResolvedValue({ data: 2, error: null });
    expect(await expectJson(await me.POST(post({ action: "save", rev: 0, listing: { service: "home" }, details: {}, papers: [] }, "/me")), 200))
      .toEqual({ chef: null, leads: 0, reviewer: false });
    expect(db.rpc).toHaveBeenLastCalledWith("chef_partner_save", { p_user_id: USER, p_rev: 0, p_listing: { service: "home" }, p_details: {}, p_papers: [], p_terms: null, p_submit: false });
    expect((await me.POST(post({ action: "send", ...DRAFT, terms: CHEF_TERMS }, "/me"))).status).toBe(200);
    expect(db.rpc).toHaveBeenLastCalledWith("chef_partner_save", expect.objectContaining({ p_terms: CHEF_TERMS, p_submit: true }));
  });
  it.each<[string, object]>([
    ["terms of another version", { action: "send", ...DRAFT, terms: "2020-01" }], ["no terms", { action: "send", ...DRAFT }],
    ["another person's id", { action: "save", ...DRAFT, userId: REVIEWER }], ["a check of ours", { action: "save", ...DRAFT, papers: [{ ...DRAFT.papers[0], kind: "tasting" }] }],
    ["two papers of a kind", { action: "save", ...DRAFT, papers: [DRAFT.papers[0], DRAFT.papers[0]] }],
    ["a hidden character", { action: "save", ...DRAFT, listing: { ...LISTING, name: "Test\u202e Kitchen" } }],
    ["a field that is not asked", { action: "save", ...DRAFT, listing: { ...LISTING, featured: "pick" } }],
    ["a date that does not exist", { action: "save", ...DRAFT, papers: [{ ...DRAFT.papers[0], expiresOn: "2026-02-30" }] }],
  ])("refuses %s", async (_, body) => {
    expect(await expectJson(await me.POST(post(body, "/me")), 400)).toMatchObject({ error: "bad_request" });
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it("tells a chef at the first save when the state is not open", async () => {
    vi.stubEnv("CHEF_STATES", "NV");
    const body = { action: "save", ...DRAFT };
    expect(await expectJson(await me.POST(post(body, "/me")), 400)).toMatchObject({ error: "chef_state", message: expect.stringContaining("in TX yet") });
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it("refuses an allergy promise in words, for a phone that did not check", async () => {
    const body = { action: "save", ...DRAFT, listing: { ...LISTING, about: "Everything I cook is gluten-free and fresh." } };
    expect(await expectJson(await me.POST(post(body, "/me")), 400)).toMatchObject({ error: "chef_words", message: expect.stringMatching(/allergies or health/) });
    expect(db.rpc).not.toHaveBeenCalled();
  });
});
