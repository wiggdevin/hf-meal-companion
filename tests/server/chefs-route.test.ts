/** /api/chefs, /me and /review: the switch, who is a reviewer, what a body may hold, and what an answer never holds. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHEF_TERMS } from "@/lib/chefs/terms";
import { HttpError } from "@/lib/server/auth";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { expectJson, jsonReq, repeatUuid } from "./_helpers";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
const db = vi.hoisted(() => ({ rpc: vi.fn(), schema: vi.fn() }));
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
const LIST = { chefs: [] as object[], more: false, asked: [] as object[], applied: false };
const READS: Record<string, unknown> = { chef_partners_list: LIST, chef_partners_to_review: { chefs: [], more: false }, chef_partner_mine: null };
/** What each function of the database answers; a write answers 2. */
const answers = (of: Record<string, unknown> = {}) => {
  const all = { ...READS, ...of };
  db.rpc.mockImplementation(async (name: string) => ({ data: name in all ? all[name] : 2, error: null }));
};
const signedIn = (userId: string) => vi.mocked(requireUser).mockResolvedValue({ userId, client: {} as never });
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetRateLimits(); signedIn(USER);
  vi.stubEnv("CHEF_PARTNERS_ENABLED", "1"); vi.stubEnv("CHEF_REVIEWER_USER_IDS", ` ${REVIEWER} `); vi.stubEnv("CHEF_STATES", "NV, TX");
  db.rpc.mockReset(); answers();
  db.schema.mockReset().mockImplementation((name: string) => { expect(name).toBe("social"); return { rpc: db.rpc }; });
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
  it("says there is no such page however often a stranger asks, and counts nothing", async () => {
    for (let i = 0; i < 130; i += 1) expect((await review.GET(get("/review"))).status).toBe(404);
    vi.stubEnv("CHEF_PARTNERS_ENABLED", "");
    for (let i = 0; i < 70; i += 1) for (const res of await Promise.all(all())) expect(res.status).toBe(404);
    vi.stubEnv("CHEF_PARTNERS_ENABLED", "1"); // the first real question still has its whole minute
    for (let i = 0; i < 60; i += 1) expect((await chefs.GET(get())).status).toBe(200);
    expect((await chefs.GET(get())).status).toBe(429);
  });
  it("reads no body that is too large", async () => {
    signedIn(REVIEWER); const pad = "x".repeat(17_000);
    for (const [route, path] of [[chefs, ""], [me, "/me"], [review, "/review"]] as const) expect((await route.POST(post({ pad }, path))).status, path).toBe(413);
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it("lets a reviewer in, and passes the reviewer's own id to the database", async () => {
    signedIn(REVIEWER);
    expect(await expectJson(await review.POST(post({ action: "unfeature", id: CHEF_ID, rev: 4 }, "/review")), 200)).toEqual({ chefs: [], more: false });
    expect(db.rpc).toHaveBeenCalledWith("chef_partner_review", { p_reviewer: REVIEWER, p_partner_id: CHEF_ID, p_rev: 4, p_action: "feature", p_data: {} });
  });
});

describe("the list, the contact and a report", () => {
  const shown = { id: CHEF_ID, mine: false, live: { ...LISTING, extra: "unlisted field" }, featured: "paid", featured_why: "Sponsored spot",
    checks: [{ kind: "tasting", checkedOn: "2026-12-01", expiresOn: null }, { kind: "kitchen", checkedOn: "2026-12-01", expiresOn: "2027-01-01" }] };
  it("shows only the fields of a listing, and only the checks its kind of service needs", async () => {
    answers({ chef_partners_list: { ...LIST, chefs: [shown], more: true, asked: [{ id: REVIEWER, name: "Paused Kitchen" }] } });
    const res = await chefs.GET(get());
    const body = await expectJson(res, 200) as { chefs: Record<string, unknown>[] };
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(JSON.stringify(body)).not.toMatch(/chef@example\.test|unlisted/);
    expect(body).toMatchObject({ more: true, asked: [{ id: REVIEWER, name: "Paused Kitchen" }], applied: false, reviewer: false });
    expect(body.chefs[0]).toMatchObject({ id: CHEF_ID, mine: false, name: "Test Kitchen", featured: { as: "paid", why: "Sponsored spot" } });
    expect((body.chefs[0].checks as { kind: string }[]).map((c) => c.kind)).toEqual(["tasting"]);
  });
  it.each([["NV, TX", ["NV", "TX"]], ["", [""]]])("asks the database for the open states only (%j)", async (open, states) => {
    vi.stubEnv("CHEF_STATES", open);
    await chefs.GET(get()); await chefs.POST(post({ action: "contact", id: CHEF_ID }));
    expect(db.rpc.mock.calls).toEqual([["chef_partners_list", { p_user_id: USER, p_states: states, p_take: 50 }],
      ["chef_partner_contact", { p_user_id: USER, p_partner_id: CHEF_ID, p_states: states }]]);
  });
  it.each([["", 50], ["?take=150", 150], ["?take=1", 50], ["?take=x", 50], ["?take=500", 500], ["?take=501", 50]])("reads a page of %j", async (query, take) => {
    signedIn(REVIEWER);
    await chefs.GET(get(query)); await review.GET(get(`/review${query}`));
    expect(db.rpc.mock.calls.map(([, args]) => args.p_take)).toEqual([take, take]);
  });
  it("hands out 20 contacts a day and no more", async () => {
    db.rpc.mockResolvedValue({ data: LISTING.contact, error: null });
    for (let i = 0; i < 20; i += 1) expect((await chefs.POST(post({ action: "contact", id: CHEF_ID }))).status).toBe(200);
    expect((await chefs.POST(post({ action: "contact", id: CHEF_ID }))).status).toBe(429);
    expect(db.rpc).toHaveBeenCalledTimes(20);
  });
  it("takes 10 reports a day from one person and no more", async () => {
    const report = () => chefs.POST(post({ action: "report", id: CHEF_ID, kind: "other", detail: "" }));
    db.rpc.mockResolvedValue({ data: false, error: null });
    for (let i = 0; i < 10; i += 1) expect((await report()).status).toBe(201);
    expect([(await report()).status, db.rpc.mock.calls.length]).toEqual([429, 10]);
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

const row = (more: object = {}) => ({ id: CHEF_ID, user_id: USER, status: "approved", listing: LISTING, details: DRAFT.details, live: LISTING, live_person: "Approved Person",
  away: false, held: null, held_why: "", featured: null, featured_why: null, note: "", submitted_at: "2026-12-01T00:00:00Z", rev: 3, reports: 0, listed: true, missing: [], checks: [], ...more });

describe("the review", () => {
  const report = { kind: "illness", detail: "Call me at 512 555 0199", at: "2026-12-20T00:00:00Z" };
  const read = async (of: object) => {
    answers({ chef_partners_to_review: { chefs: [{ ...row(), open: [], ...of }], more: true } });
    return (await expectJson(await review.GET(get("/review")), 200)) as { chefs: Record<string, unknown>[]; more: boolean };
  };
  beforeEach(() => { signedIn(REVIEWER); });
  it("answers to the row and its reports, so a report nobody read yet makes the screen out of date", async () => {
    expect(await read({ rev: 3, reports: 2, open: [report, report] })).toMatchObject({ more: true, chefs: [{ rev: 5, reports: [report, report], listed: true, liveName: "Test Kitchen" }] });
  });
  it("keeps it from a reviewer that somebody reported the reviewer's own listing", async () => {
    const [own] = (await read({ user_id: REVIEWER, held: "report", rev: 3, reports: 2 })).chefs;
    expect(own).toMatchObject({ mine: true, heldBy: "reviewer", rev: 3, reports: [] });
  });
  it("keeps the row that was answered on the page, however long the page is", async () => {
    await review.POST(post({ action: "release", id: CHEF_ID, rev: 5 }, "/review?take=100"));
    expect(db.rpc).toHaveBeenLastCalledWith("chef_partners_to_review", { p_reviewer: REVIEWER, p_states: ["NV", "TX"], p_take: 100, p_also: CHEF_ID });
  });
  it.each([["", null], [`&also=${CHEF_ID}`, CHEF_ID], ["&also=x", null]])("reads the page with %j", async (also, id) => {
    await review.GET(get(`/review?take=50${also}`));
    expect(db.rpc).toHaveBeenLastCalledWith("chef_partners_to_review", expect.objectContaining({ p_also: id }));
  });
  it.each([["hold", "", 200], ["hold", "We look into it", 200], ["changes", "", 400], ["reopen", " ", 400], ["decline", "", 400]])(
    "takes %s with the words %j: %i", async (action, note, status) => {
      expect((await review.POST(post({ action, id: CHEF_ID, rev: 3, note }, "/review"))).status).toBe(status);
    });
  it("takes no paid spot: money from a chef needs its own legal answer first", async () => {
    const body = (as: string) => ({ action: "feature", id: CHEF_ID, rev: 3, as, why: "The stew we still talk about" });
    expect((await review.POST(post(body("paid"), "/review"))).status).toBe(400);
    expect(db.rpc).not.toHaveBeenCalled();
    expect((await review.POST(post(body("pick"), "/review"))).status).toBe(200);
  });
  it("refuses an allergy promise on a featured card too", async () => {
    const body = { action: "feature", id: CHEF_ID, rev: 3, as: "pick", why: "100% gluten-free and so good" };
    expect(await expectJson(await review.POST(post(body, "/review")), 400)).toMatchObject({ error: "chef_words" });
    expect(db.rpc).not.toHaveBeenCalled();
  });
});

describe("a chef's own row", () => {
  it("tells a paused chef what to change apart from why it is paused, and not that somebody reported them", async () => {
    answers({ chef_partner_mine: { ...row({ status: "changes", held: "report", note: "Send a newer certificate", reports: 1 }), leads: 2 } });
    const res = await expectJson(await me.GET(get("/me")), 200);
    expect(res).toMatchObject({ leads: 2, chef: { rev: 3, held: true, heldWhy: "", note: "Send a newer certificate" } });
    expect(JSON.stringify(res), "not that somebody reported the chef").not.toContain("report");
    expect(db.rpc.mock.calls).toEqual([["chef_partner_mine", { p_user_id: USER, p_states: ["NV", "TX"] }]]);
  });
  it("saves a draft and sends an application as the signed-in person", async () => {
    expect(await expectJson(await me.POST(post({ action: "save", rev: 0, listing: { service: "home" }, details: {}, papers: [] }, "/me")), 200))
      .toEqual({ chef: null, leads: 0, reviewer: false });
    expect(db.rpc).toHaveBeenCalledWith("chef_partner_save", { p_user_id: USER, p_rev: 0, p_listing: { service: "home" }, p_details: {}, p_papers: [], p_terms: null, p_submit: false });
    expect((await me.POST(post({ action: "send", ...DRAFT, terms: CHEF_TERMS }, "/me"))).status).toBe(200);
    expect(db.rpc).toHaveBeenCalledWith("chef_partner_save", expect.objectContaining({ p_terms: CHEF_TERMS, p_submit: true }));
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
