/** Support cases on the local database: the real route, the real wall, two accounts and a marker that must stay inside. */
import "./local-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_READY, authReq, localPair, resetRateLimits, rowsOf, runSql } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { POST as FEEDBACK } from "@/app/api/feedback/route";
import * as review from "@/app/api/support/review/route";
import { caseIdOf, listCases, type CasePage } from "@/lib/server/support/restricted";
import type { SupportList } from "@/lib/support/types";
import { readDown, readMig } from "../migrations/_sql-read";

const FILE = "20270201090200_support_cases.sql";
// Letters only: a run of digits counts as a phone or card number.
const marker = `marker-${randomUUID().replace(/[^a-f]/g, "")}q`;
describe.skipIf(!LOCAL_READY)("support cases (canary)", () => {
  const c = localPair("support-cases", routeAdmin);
  beforeEach(() => { resetRateLimits(); vi.stubEnv("VERCEL_ENV", "development"); vi.stubEnv("MEMBERSHIP_ENABLED", "1"); });
  afterAll(() => vi.unstubAllEnvs());
  const send = async (who: "a" | "b", message: string) =>
    (await FEEDBACK(authReq(c[who], "/api/feedback", { body: { message, screen: "/foods" }, headers: { "x-real-ip": "10.0.0.9" } }))).status;
  const casesOf = (user: string) => runSql(`select s.id || '|' || s.category || '|' || s.status || '|' || s.priority || '|' || s.revision
    from public.support_cases s join public.feedback f on f.id = s.feedback_id where f.user_id = '${user}' order by s.updated_at`)
    .split("\n").filter(Boolean).map((l) => l.split("|"));
  const page = (cursor: string | null = null, limit?: number, later = 60_000) =>
    listCases(c.admin, { cursor, limit, templates: { billing: ["billing_where_invoice"] }, now: new Date(Date.now() + later) });
  /** Every case after a cursor, page by page. */
  const readAll = async (from: string | null, limit: number) => {
    const items: CasePage["items"] = [];
    for (let cursor = from; ;) {
      const next = await page(cursor, limit);
      if (next.items.length === 0) { expect(next.cursor).toBe(cursor); return { items, cursor }; }
      expect(next.cursor! > (cursor ?? "")).toBe(true);
      items.push(...next.items); cursor = next.cursor;
    }
  };

  it("stores words once, sorts the case, and lets no word, account or screen out", async () => {
    const start = (await readAll(null, 100)).cursor;
    expect(await send("a", "Where is my invoice?")).toBe(201);
    expect(await send("a", `My allergy got worse ${marker}`)).toBe(201);
    expect(await send("b", `Hello ${marker}`)).toBe(201);
    expect(casesOf(c.a.id).map((r) => r.slice(1))).toEqual([["billing", "open", "normal", "1"], ["restricted", "escalated", "normal", "1"]]);
    expect(casesOf(c.b.id).map((r) => r.slice(1))).toEqual([["unknown", "escalated", "normal", "1"]]);
    expect((await rowsOf("feedback", c.a.id, "message", c.admin))).toHaveLength(2);

    const { items } = await readAll(start, 1);
    const mine = items.filter((i) => [...casesOf(c.a.id), ...casesOf(c.b.id)].some(([id]) => id === caseIdOf(i.ref)));
    expect(mine.map((i) => [i.category, i.allowedTemplates])).toEqual([["billing", ["billing_where_invoice"]], ["restricted", []], ["unknown", []]]);
    for (const secret of [marker, "invoice?", c.a.id, c.b.id, "/foods"]) expect(JSON.stringify(items)).not.toContain(secret);
    expect(runSql(`select count(*) from public.support_cases s where to_jsonb(s)::text like '%${marker}%'`)).toBe("0");
  });

  it("holds a new case back until it has settled", async () => {
    expect(await send("a", "Where is my invoice?")).toBe(201);
    const id = casesOf(c.a.id).at(-1)![0];
    const seen = async (later: number) => {
      for (let cursor: string | null = null; ;) {
        const p: CasePage = await page(cursor, 100, later);
        if (p.items.some((i) => caseIdOf(i.ref) === id)) return true;
        if (p.items.length === 0) return false;
        cursor = p.cursor;
      }
    };
    expect([await seen(0), await seen(60_000)]).toEqual([false, true]);
  });

  it("raises the revision on every change and shows the case again after the old cursor", async () => {
    const [id] = casesOf(c.a.id)[0], { cursor } = await readAll(null, 100);
    const [before] = casesOf(c.a.id);
    const change = await c.admin.from("support_cases").update({ status: "resolved" }).eq("id", id).eq("revision", Number(before[4])).select("revision");
    expect(change.data).toEqual([{ revision: Number(before[4]) + 1 }]);
    expect((await c.admin.from("support_cases").update({ status: "open" }).eq("id", id).eq("revision", Number(before[4])).select("id")).data).toEqual([]);
    expect((await c.admin.from("support_cases").update({ revision: 1 }).eq("id", id)).error?.code).toBe("42501");
    expect((await readAll(cursor, 100)).items).toEqual([expect.objectContaining({ ref: `case_${id.replaceAll("-", "")}`, status: "resolved", allowedTemplates: [] })]);
  });

  it("writes neither the message nor the case when one of them is refused", async () => {
    const count = () => runSql(`select count(*) from public.feedback where user_id = '${c.a.id}'`);
    const before = count();
    expect((await c.admin.rpc("support_receive", { p_user_id: c.a.id, p_message: marker, p_screen: null, p_app_build: null,
      p_category: "other", p_priority: "normal" })).error?.code).toBe("23514");
    expect(count()).toBe(before);
  });

  it("gives a signed-in account no way in", async () => {
    expect((await c.a.client.from("support_cases").select("id")).error?.code).toBe("42501");
    expect((await c.a.client.rpc("support_receive", { p_user_id: c.b.id, p_message: "x", p_screen: null, p_app_build: null,
      p_category: "billing", p_priority: "normal" })).error?.code).toBe("42501");
    expect(runSql(`select relrowsecurity || ':' || relforcerowsecurity from pg_class where oid = 'public.support_cases'::regclass`)).toBe("true:true");
  });

  it("with membership off writes the message and no case", async () => {
    vi.stubEnv("MEMBERSHIP_ENABLED", "");
    const [cases, words] = [casesOf(c.b.id).length, (await rowsOf("feedback", c.b.id, "id", c.admin)).length];
    expect(await send("b", "Where is my invoice?")).toBe(201);
    expect([casesOf(c.b.id).length, (await rowsOf("feedback", c.b.id, "id", c.admin)).length]).toEqual([cases, words + 1]);
  });

  it("shows the words to a named reviewer only, without who wrote them, and closes the message with its case", async () => {
    const PATH = "/api/support/review", words = `I feel sick today ${marker}`;
    expect(await send("a", words)).toBe(201);
    const [id, text] = [casesOf(c.a.id).at(-1)![0], () => review.GET(authReq(c.b, `${PATH}?take=300`)).then((r) => r.text())];
    const message = runSql(`select feedback_id from public.support_cases where id = '${id}'`);
    const move = (who: "a" | "b", closed: boolean) => review.POST(authReq(c[who], PATH, { body: { id: message, closed } })).then((r) => r.status);
    const log = () => runSql(`select actor || ' ' || action from public.support_message_log where feedback_id = '${message}' order by created_at`).split("\n").filter(Boolean);
    const state = () => runSql(`select s.status || ' ' || coalesce(f.closed_by::text, '-') from public.support_cases s join public.feedback f on f.id = s.feedback_id where s.id = '${id}'`);
    vi.stubEnv("SUPPORT_REVIEWER_USER_IDS", c.b.id);
    expect([(await review.GET(authReq(c.a, PATH))).status, await move("a", true), log(), state()]).toEqual([404, 404, [], "escalated -"]);

    const shown = await text(), { items } = JSON.parse(shown) as SupportList;
    expect(items.find((i) => i.id === message)).toMatchObject({ text: words, kind: "restricted", screen: "/foods", caseRef: `case_${id.replaceAll("-", "")}`, closed: null });
    expect(shown).not.toContain(c.a.id);
    expect([await move("b", true), state(), (await text()).includes(message)]).toEqual([200, `resolved ${c.b.id}`, false]);
    expect([await move("b", false), state(), log()]).toEqual([200, "escalated -", ["read", "closed", "reopened"].map((did) => `${c.b.id} ${did}`)]);
    expect((await c.b.client.from("support_message_log").select("id")).error?.code).toBe("42501");
    expect((await c.b.client.rpc("support_close_message", { p_reviewer: c.b.id, p_message: message, p_closed: true })).error?.code).toBe("42501");
  });

  it("goes with the account, and leaves the other one alone", async () => {
    const [ids, b] = [casesOf(c.a.id).map(([id]) => `'${id}'`), casesOf(c.b.id)];
    expect(ids.length).toBeGreaterThan(0);
    expect(runSql(`select public.delete_account('${c.a.id}') ->> 'status'`)).toBe("deleted");
    expect(runSql(`select count(*) from public.support_cases where id in (${ids.join(",")})`)).toBe("0");
    expect(casesOf(c.b.id)).toEqual(b);
  });

  it("can be taken back and applied again, but not over recorded cases", () => {
    // The replies depend on the cases, so their table goes first.
    const wrapped = (force: boolean) => `begin; set local app.allow_down_data_loss = 'on'; ${readDown("20270201090600_support_replies.sql")}
      set local app.allow_down_data_loss = '${force ? "on" : "off"}'; ${readDown(FILE)}
      ${readMig(FILE)} select count(*) from public.support_cases; rollback;`;
    expect(() => runSql(wrapped(false))).toThrow(/support_cases holds rows/);
    expect(runSql(wrapped(true)).split("\n")).toContain("0");
  });
});
