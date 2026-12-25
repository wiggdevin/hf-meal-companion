/** /api/chefs, /me and /review: the switch, who is a reviewer, what a body may hold, and what an answer never holds. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHEF_TERMS } from "@/lib/chefs/terms";
import { HttpError } from "@/lib/server/auth";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { expectJson, jsonReq, repeatUuid } from "./_helpers";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
const db = vi.hoisted(() => ({ rpc: vi.fn(), row: vi.fn(), schema: vi.fn() }));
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
  db.schema.mockReset().mockImplementation((name: string) => {
    expect(name).toBe("social");
    const query: Record<string, unknown> = { maybeSingle: db.row, returns: async () => ({ data: [], error: null }) };
    for (const step of ["select", "eq", "not", "is", "order", "limit", "gte"]) query[step] = () => query;
    return { rpc: db.rpc, from: () => query };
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
    expect(body).toMatchObject({ applied: false, reviewer: false });
    expect(body.chefs[0]).toMatchObject({ id: CHEF_ID, mine: false, name: "Test Kitchen", featured: { as: "paid", why: "Sponsored spot" } });
    expect((body.chefs[0].checks as { kind: string }[]).map((c) => c.kind)).toEqual(["tasting"]);
  });
  const contacts = () => db.rpc.mockImplementation(async (name: string) => ({ data: name === "chef_partners_shown" ? [shown] : LISTING.contact, error: null }));
  it.each(["", "NV", "T", "*"])("lists nobody and gives no contact in a state that is not open (%j)", async (open) => {
    vi.stubEnv("CHEF_STATES", open); contacts();
    expect(await expectJson(await chefs.GET(get()), 200)).toMatchObject({ chefs: [] });
    expect(await expectJson(await chefs.POST(post({ action: "contact", id: CHEF_ID })), 404)).toMatchObject({ error: "chef_not_found" });
    expect(db.rpc).not.toHaveBeenCalledWith("chef_partner_contact", expect.anything());
  });
  it("hands out 20 contacts a day and no more", async () => {
    contacts();
    for (let i = 0; i < 20; i += 1) expect((await chefs.POST(post({ action: "contact", id: CHEF_ID }))).status).toBe(200);
    expect((await chefs.POST(post({ action: "contact", id: CHEF_ID }))).status).toBe(429);
    expect(db.rpc.mock.calls.filter(([name]) => name === "chef_partner_contact")).toHaveLength(20);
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

describe("a chef's own row", () => {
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
