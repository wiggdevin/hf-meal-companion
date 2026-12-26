import "./local-only";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CHEF_TERMS } from "@/lib/chefs/terms";
import type { ChefMe, ReviewChef, ShownChef } from "@/lib/chefs/types";
import * as chefs from "@/app/api/chefs/route";
import * as me from "@/app/api/chefs/me/route";
import * as review from "@/app/api/chefs/review/route";
import { adminClient, HAS_BRANCH } from "../helpers/supabase";
import { authReq, createAccountPool, setLocalPublicEnv, type LocalAccount } from "./_admin-helpers";

vi.mock("server-only", () => ({}));
const pool = createAccountPool("chefs");
const CANARY = { legalName: "Canary Legal Name", phone: "512 555 0142", number: "CANARY-77", email: "canary-chef@example.test" };
const LISTING = { name: "Test Kitchen", service: "home", city: "Austin", state: "TX", about: "Rice bowls and stews, cooked for your week.",
  styles: ["batch"], weekFrom: 300, weekTo: 500, contact: { kind: "email", value: CANARY.email } };
const paper = (kind: string) => ({ kind, issuer: "Test issuer", reference: CANARY.number, expiresOn: "2099-01-01" });
const application = { listing: LISTING, details: { legalName: CANARY.legalName, phone: CANARY.phone }, papers: [paper("food_safety"), paper("insurance")] };

const good = async <T>(res: Response, status = 200): Promise<T> => {
  const body = await res.json(); expect(res.status, JSON.stringify(body)).toBe(status); return body as T;
};
const mine = async (a: LocalAccount) => good<ChefMe>(await me.GET(authReq(a, "/api/chefs/me")));
const act = (a: LocalAccount, body: object) => me.POST(authReq(a, "/api/chefs/me", { body }));
const list = async (a: LocalAccount) => (await good<{ chefs: ShownChef[] }>(await chefs.GET(authReq(a, "/api/chefs")))).chefs;
const asked = async (a: LocalAccount) => (await good<{ asked: object[] }>(await chefs.GET(authReq(a, "/api/chefs")))).asked;
const ask = (a: LocalAccount, body: object) => chefs.POST(authReq(a, "/api/chefs", { body }));
const queue = async (a: LocalAccount) => (await good<{ chefs: ReviewChef[] }>(await review.GET(authReq(a, "/api/chefs/review")))).chefs;

describe.skipIf(!HAS_BRANCH)("chef partners, with real accounts (canary)", () => {
  let chef: LocalAccount, reviewer: LocalAccount, eater: LocalAccount;
  const decide = async (id: string, action: object, by = reviewer) => {
    const { rev } = (await queue(reviewer)).find((c) => c.id === id)!;
    return review.POST(authReq(by, "/api/chefs/review", { body: { id, rev, ...action } }));
  };
  beforeAll(async () => {
    setLocalPublicEnv();
    [chef, reviewer, eater] = await Promise.all([pool.create("chef"), pool.create("reviewer"), pool.create("eater")]);
  });
  beforeEach(() => {
    vi.stubEnv("CHEF_PARTNERS_ENABLED", "1"); vi.stubEnv("CHEF_REVIEWER_USER_IDS", reviewer.id); vi.stubEnv("CHEF_STATES", "TX");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterAll(async () => { vi.unstubAllEnvs(); await pool.cleanup(); });

  it("goes from a normal account to a listing, and a report takes it down", async () => {
    expect(await mine(chef)).toEqual({ chef: null, leads: 0, reviewer: false });
    await good(await act(chef, { action: "save", rev: 0, listing: { service: "home" }, details: {}, papers: [] }));
    expect(await queue(reviewer), "a draft nobody sent stays with the chef").toEqual([]);
    const sent = await good<ChefMe>(await act(chef, { action: "send", ...application, rev: (await mine(chef)).chef!.rev, terms: CHEF_TERMS }));
    expect(sent.chef).toMatchObject({ status: "submitted", listed: false, papers: expect.arrayContaining([paper("insurance")]) });

    const [{ id }] = await queue(reviewer);
    expect((await decide(id, { action: "approve" })).status, "not checked yet").toBe(409);
    for (const kind of ["identity", "food_safety", "insurance", "tasting"]) await good(await decide(id, { action: "verify", kind }));
    await good(await decide(id, { action: "verify", kind: "background", expiresOn: "2099-01-01" }));
    expect(await list(eater), "checked, not approved").toEqual([]);
    await good(await decide(id, { action: "approve" }));
    await good(await decide(id, { action: "feature", as: "pick", why: "The best stew we tasted" }));

    const shown = await list(eater);
    expect(shown).toMatchObject([{ id, mine: false, name: "Test Kitchen", featured: { as: "pick" } }]);
    for (const secret of Object.values(CANARY)) expect(JSON.stringify(shown), secret).not.toContain(secret);
    expect((await list(chef))[0].mine).toBe(true);
    vi.stubEnv("CHEF_STATES", "NV");
    expect([await list(eater), (await mine(chef)).chef!.listed, (await ask(eater, { action: "contact", id })).status], "the state was closed").toEqual([[], false, 404]);
    vi.stubEnv("CHEF_STATES", "TX");

    expect(await good(await ask(eater, { action: "contact", id }))).toEqual({ contact: LISTING.contact });
    expect(await asked(eater), "still on the list").toEqual([]);
    const after = await mine(chef);
    expect([after.leads, JSON.stringify(after).includes(eater.id)], "a count, never who").toEqual([1, false]);

    await good(await ask(eater, { action: "report", id, kind: "illness", detail: "Two of us got sick" }), 201);
    expect([await list(eater), await asked(eater), await asked(reviewer)], "off the list, and still there to report").toEqual([[], [{ id, name: "Test Kitchen" }], []]);
    expect((await ask(eater, { action: "contact", id })).status).toBe(404);
    const held = await mine(chef);
    expect([held.chef!.held, JSON.stringify(held).includes("got sick")], "paused, without the words").toEqual([true, false]);
    expect(held.chef!.rev, "what the chef is typing can still be saved").toBe(after.chef!.rev);
    expect((await queue(reviewer))[0]).toMatchObject({ heldBy: "report", reports: [{ kind: "illness", detail: "Two of us got sick" }] });
    expect(JSON.stringify(await queue(reviewer))).not.toContain(eater.id);
    await good(await decide(id, { action: "release" }));
    expect(await list(eater)).toHaveLength(1);
  });
  it("shows another account nothing, through the app or straight at the database", async () => {
    const [{ id, rev }] = await queue(reviewer);
    for (const a of [eater, chef]) {
      expect((await review.GET(authReq(a, "/api/chefs/review"))).status).toBe(404);
      expect((await review.POST(authReq(a, "/api/chefs/review", { body: { action: "approve", id, rev } }))).status).toBe(404);
    }
    expect((await mine(eater)).chef).toBeNull();
    for (const table of ["chef_partners", "chef_partner_checks", "chef_partner_events", "chef_leads", "chef_reports"]) {
      const { data, error } = await eater.client.schema("social").from(table).select("*");
      expect([data ?? [], error !== null], table).toEqual([[], true]);
    }
    const { error } = await eater.client.schema("social").rpc("chef_partner_review",
      { p_reviewer: reviewer.id, p_partner_id: id, p_rev: rev, p_action: "hold", p_data: {} });
    expect(error).not.toBeNull();
  });
  it("lets no reviewer decide about their own listing", async () => {
    vi.stubEnv("CHEF_REVIEWER_USER_IDS", `${reviewer.id},${chef.id}`);
    const [{ id }] = await queue(reviewer);
    expect(await good(await decide(id, { action: "feature", as: "pick", why: "Me" }, chef), 403)).toMatchObject({ error: "chef_own" });
    await good(await ask(eater, { action: "report", id, kind: "other", detail: "Came late" }), 201);
    expect((await queue(reviewer))[0].reports).toMatchObject([{ detail: "Came late" }]);
    expect((await queue(chef))[0]).toMatchObject({ mine: true, reports: [] });
  });
  it("still takes a report about a declined chef from a person who asked for the contact", async () => {
    const [{ id }] = await queue(reviewer);
    await good(await decide(id, { action: "decline", note: "Not any more." }));
    expect([await list(eater), await asked(eater), (await mine(chef)).chef!.note]).toEqual([[], [{ id, name: "Test Kitchen" }], "Not any more."]);
    await good(await ask(eater, { action: "report", id, kind: "illness", detail: "It was the soup" }), 201);
    expect((await queue(reviewer))[0]).toMatchObject({ status: "declined", heldBy: null, reports: [{ detail: "It was the soup" }] });
    expect((await ask(reviewer, { action: "report", id, kind: "illness", detail: "" })).status, "never asked").toBe(404);
  });
  it("leaves nothing behind when the chef's account is deleted", async () => {
    const { error } = await adminClient().auth.admin.deleteUser(chef.id);
    expect(error).toBeNull();
    expect([await queue(reviewer), await list(eater)]).toEqual([[], []]);
  });
});
