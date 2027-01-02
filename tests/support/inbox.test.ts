/** Who may read the messages from Settings, in what order they come, and that no word leaves before the reading is on record. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const uuid = (n: number) => `${String(n).repeat(8)}-4444-4444-8444-121212121212`;
const [REVIEWER, OTHER, WRITER, CASE, PLAIN, NEWEST, URGENT, ANSWERED] = [1, 2, 3, 4, 5, 6, 7, 8].map(uuid);
type Row = { id: string; user_id: string; message: string; screen: string | null; created_at: string; closed_at: string | null; closed_by: string | null;
  support_cases: { id: string; category: string; priority: string } | null };
type Closing = { p_reviewer: string; p_message: string; p_closed: boolean };
const db = vi.hoisted(() => ({ rows: [] as object[], log: [] as object[], calls: [] as string[], refuse: "" }));
const who = vi.hoisted(() => ({ userId: "" }));

/** Answers as the tables would, and knows only what the inbox may ask. */
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({
  from(table: string) {
    const refused = db.refuse === table ? { data: null, count: null, error: { code: "42P01", message: "marker" } } : null;
    if (table === "support_message_log") return { insert: async (rows: object[]) => {
      db.calls = [...db.calls, "log"];
      if (!refused) db.log = [...db.log, ...rows];
      return refused ?? { error: null };
    } };
    if (table !== "feedback") throw new Error(`asked ${table}`);
    let rows = db.rows as Row[];
    const query = {
      select: (_columns: string, opts?: { head?: boolean }) => { db.calls = [...db.calls, opts?.head ? "count" : "read"]; return query; },
      is: () => { rows = rows.filter((r) => r.closed_at === null); return query; },
      not: () => { rows = rows.filter((r) => r.closed_at !== null); return query; },
      order: (column: keyof Row, opts?: { ascending?: boolean }) => {
        if (opts?.ascending === false) rows = [...rows].sort((a, b) => String(b[column]).localeCompare(String(a[column])));
        return query;
      },
      range: async (from: number, to: number) => refused ?? { data: rows.slice(from, to + 1), count: rows.length, error: null },
      then: (ok: (v: unknown) => void) => ok(refused ?? { count: rows.length, error: null }),
    };
    return query;
  },
  async rpc(name: string, args: Closing) {
    expect(name).toBe("support_close_message");
    db.calls = [...db.calls, "close"];
    const row = (db.rows as Row[]).find((r) => r.id === args.p_message);
    if (row) Object.assign(row, args.p_closed ? { closed_at: "2027-03-02T09:00:00Z", closed_by: args.p_reviewer } : { closed_at: null, closed_by: null });
    return { data: Boolean(row), error: null };
  },
}) }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...await orig<typeof import("@/lib/server/auth")>(), requireUser: async () => ({ userId: who.userId }) }));
vi.mock("@/lib/server/page-user", () => ({ pageUserId: async () => who.userId || undefined }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/components/support/SupportInbox", () => ({ default: () => null }));

import * as route from "@/app/api/support/review/route";
import SupportReviewPage, { generateMetadata } from "@/app/support/review/page";
import { readAppCapabilities } from "@/lib/capabilities";
import type { SupportList } from "@/lib/support/types";

const NOT_FOUND = { digest: "NEXT_HTTP_ERROR_FALLBACK;404" };
const row = (id: string, message: string, over: Partial<Row> = {}): Row => ({ id, user_id: WRITER, message, screen: null,
  created_at: `2027-03-01T0${id[0]}:00:00Z`, closed_at: null, closed_by: null, support_cases: null, ...over });
const get = (query = "") => route.GET(new Request(`https://app.test/api/support/review${query}`));
const list = async (query = ""): Promise<SupportList> => { const res = await get(query); expect(res.status).toBe(200); return res.json(); };
const post = (body: unknown) => route.POST(new Request("https://app.test/api/support/review", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.stubEnv("SUPPORT_REVIEWER_USER_IDS", ` ${OTHER}, ${REVIEWER.toUpperCase()} `);
  who.userId = REVIEWER;
  Object.assign(db, { log: [], calls: [], refuse: "", rows: [
    row(PLAIN, "Where is my invoice?", { screen: "/foods" }), row(NEWEST, "The soup page is lovely"),
    row(URGENT, "I took an overdose", { created_at: "2027-01-01T00:00:00Z" }),
    row(ANSWERED, "How do I cancel my membership?", { closed_at: "2027-03-01T10:00:00Z", support_cases: { id: CASE, category: "cancellation", priority: "normal" } }),
  ] });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("who may read the messages", () => {
  it.each([["nobody is named", undefined], ["the list is empty", ""], ["it holds only commas", " , ,"], ["it is a star", "*"], ["another account is named", OTHER]])(
    "there is no page and no route when %s", async (_name, value) => {
      vi.stubEnv("SUPPORT_REVIEWER_USER_IDS", value);
      for (const res of [await get(), await get("?show=closed"), await get("?show=count"), await post({ id: PLAIN, closed: true })]) {
        expect([res.status, await res.json()]).toEqual([404, { error: "not_found", message: "There is nothing here." }]);
      }
      await expect(SupportReviewPage()).rejects.toMatchObject(NOT_FOUND);
      expect(await generateMetadata()).toEqual({});
      expect(db.calls).toEqual([]);
    });

  it("opens the page for a named account, and never for nobody", async () => {
    await expect(SupportReviewPage()).resolves.toBeTruthy();
    expect(await generateMetadata()).toEqual({ title: "Messages" });
    who.userId = "";
    vi.stubEnv("SUPPORT_REVIEWER_USER_IDS", "");
    await expect(SupportReviewPage()).rejects.toMatchObject(NOT_FOUND);
  });

  it("lets Settings ask only while somebody is named", () => {
    expect(["", " ", REVIEWER].map((ids) => readAppCapabilities({ SUPPORT_REVIEWER_USER_IDS: ids }).support)).toEqual([undefined, undefined, true]);
  });
});

describe("the open messages", () => {
  it("come urgent first, then the newest, sorted by their words while there is no case", async () => {
    const { items, total } = await list();
    expect([total, items.map((i) => [i.id, i.kind, i.urgent])]).toEqual([3, [[URGENT, "restricted", true], [NEWEST, "unknown", false], [PLAIN, "billing", false]]]);
    expect(items[2]).toEqual({ id: PLAIN, text: "Where is my invoice?", at: "2027-03-01T05:00:00Z", kind: "billing", urgent: false, screen: "/foods", caseRef: null, closed: null });
  });

  it("take kind, urgency and reference from the case where there is one, and never name the account", async () => {
    const ref = `case_${CASE.replaceAll("-", "")}`;
    db.rows = [row(PLAIN, "Hello"), row(NEWEST, "Where is my invoice?", { support_cases: { id: CASE, category: "unknown", priority: "normal" } }),
      row(ANSWERED, "Hello", { created_at: "2026-01-01T00:00:00Z", support_cases: { id: CASE, category: "technical", priority: "urgent" } })];
    const { items } = await list();
    expect(items.map((i) => [i.id, i.kind, i.urgent, i.caseRef])).toEqual([[ANSWERED, "technical", true, ref], [NEWEST, "billing", false, ref], [PLAIN, "unknown", false, null]]);
    expect(JSON.stringify(items)).not.toContain(WRITER);
  });

  it("are on record as read, each one that is shown and by whom, before they are sent", async () => {
    db.rows = Array.from({ length: 40 }, (_, i) => row(`${String(i).padStart(8, "0")}-4444-4444-8444-121212121212`, "Hello"));
    const { items, total } = await list();
    expect([items.length, total, db.calls]).toEqual([30, 40, ["read", "log"]]);
    expect(db.log).toEqual(items.map(({ id }) => ({ feedback_id: id, actor: REVIEWER, action: "read" })));
    expect((await list("?take=9999")).items).toHaveLength(40);
  });

  it.each(["support_message_log", "feedback"])("are not sent when %s cannot be reached", async (table) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.refuse = table;
    const res = await get();
    expect([res.status, res.headers.get("cache-control"), await res.json()]).toEqual([503, "private, no-store",
      { error: "support_unavailable", message: "The messages could not be reached. Try again." }]);
  });

  it("are counted for Settings without reading one", async () => {
    expect([await (await get("?show=count")).json(), db.calls, db.log]).toEqual([{ open: 3 }, ["count"], []]);
    db.refuse = "feedback";
    expect(await (await get("?show=count")).json()).toEqual({ open: null });
  });
});

describe("closing a message", () => {
  it("moves it to the closed ones with who did it, and back", async () => {
    expect((await post({ id: PLAIN.toUpperCase(), closed: true })).status).toBe(200);
    expect((await list()).items.map((i) => i.id)).toEqual([URGENT, NEWEST]);
    expect((await list("?show=closed")).items.map((i) => [i.id, i.closed])).toEqual([[PLAIN, { at: "2027-03-02T09:00:00Z", by: "you" }],
      [ANSWERED, { at: "2027-03-01T10:00:00Z", by: "email" }]]);
    who.userId = OTHER;
    expect((await list("?show=closed")).items[0]?.closed?.by).toBe("reviewer");
    expect((await post({ id: PLAIN, closed: false })).status).toBe(200);
    expect((await list()).total).toBe(3);
  });

  it("says when the message is gone, and refuses what is no answer", async () => {
    expect([(await post({ id: CASE, closed: true })).status, db.calls]).toEqual([404, ["close"]]);
    for (const body of [{}, { id: "x", closed: true }, { id: PLAIN }, { id: PLAIN, closed: true, by: OTHER }]) expect((await post(body)).status).toBe(400);
    expect(db.calls).toEqual(["close"]);
  });
});
