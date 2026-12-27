import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { CASE_CATEGORIES } from "@/lib/server/support/classify";
import { caseIdOf, listCases, templatesFor, type CaseTemplates } from "@/lib/server/support/restricted";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const HEX = ID.replaceAll("-", "");
const NOW = new Date("2027-02-01T12:00:00.000Z");
const TEMPLATES: CaseTemplates = { billing: ["billing_where_invoice"], cancellation: ["cancel_how_to"] };
const row = (over: object = {}) => ({ id: ID, revision: 2, category: "billing", status: "open", priority: "normal",
  updated_at: "2027-02-01T11:00:00.123+00:00", ...over });
/** Records the calls of one query and answers it. */
function fake(answer: { data?: unknown; error?: unknown }) {
  const calls: [string, ...unknown[]][] = [];
  const query: Record<string, unknown> = { then: (ok: (v: unknown) => void) => ok({ data: null, error: null, ...answer }) };
  for (const name of ["select", "lte", "order", "limit", "or"]) query[name] = (...args: unknown[]) => { calls.push([name, ...args]); return query; };
  return { calls, admin: { from: (table: string) => { calls.push(["from", table]); return query; } } as unknown as SupabaseClient };
}
const list = (admin: SupabaseClient, cursor: string | null = null) => listCases(admin, { cursor, templates: TEMPLATES, now: NOW });

describe("listCases", () => {
  it("gives exactly the agreed fields, whatever else a row holds", async () => {
    const { admin, calls } = fake({ data: [row({ message: "marker-7f3a", user_id: "marker-user", screen: "/marker" })] });
    const page = await list(admin);
    expect(page).toEqual({ version: 1, observedAt: "2027-02-01T12:00:00.000Z", cursor: `${Date.parse("2027-02-01T11:00:00.123Z")}.${HEX}`,
      items: [{ ref: `case_${HEX}`, revision: 2, category: "billing", status: "open", priority: "normal", allowedTemplates: ["billing_where_invoice"] }] });
    expect(JSON.stringify(page)).not.toContain("marker");
    expect(calls.slice(0, 2)).toEqual([["from", "support_cases"], ["select", "id, revision, category, status, priority, updated_at"]]);
    expect(calls).toContainEqual(["lte", "updated_at", "2027-02-01T11:59:50.000Z"]);
    expect(calls).toContainEqual(["limit", 100]);
  });

  it("goes on after the cursor and gives it back when nothing is new", async () => {
    const { admin, calls } = fake({ data: [] });
    const cursor = `1801479600123.${HEX}`, at = new Date(1801479600123).toISOString();
    expect(await list(admin, cursor)).toMatchObject({ items: [], cursor });
    expect(calls).toContainEqual(["or", `updated_at.gt.${at},and(updated_at.eq.${at},id.gt.${ID})`]);
    expect((await list(fake({ data: [] }).admin)).cursor).toBeNull();
  });

  it.each(["", "x", `180147960012.${HEX}`, `1801479600123.${HEX}0`, `1801479600123.${HEX.toUpperCase()}`, `1801479600123.${HEX}\n`,
    `1801479600123.${HEX},id.gt.0`])("refuses the cursor %j", async (cursor) => {
    await expect(list(fake({ data: [] }).admin, cursor)).rejects.toMatchObject({ status: 400 });
  });

  it("keeps the database's own words out of the error", async () => {
    const { admin } = fake({ error: { code: "42P01", message: "marker-7f3a", details: "marker-7f3a" } });
    const error = await list(admin).catch((e: unknown) => e as Error);
    expect(error).toMatchObject({ status: 503, code: "cases_unavailable", cause: { code: "42P01" } });
    expect(JSON.stringify([error, (error as Error).message, (error as Error).cause])).not.toContain("marker");
  });
});

it("offers templates for an open case of a known subject only", () => {
  const all = Object.fromEntries(CASE_CATEGORIES.map((c) => [c, ["any"]])) as CaseTemplates;
  for (const category of CASE_CATEGORIES) {
    const known = category !== "restricted" && category !== "unknown";
    expect(templatesFor({ category, status: "open", priority: "normal" }, all)).toEqual(known ? ["any"] : []);
    expect(templatesFor({ category, status: "open", priority: "urgent" }, all)).toEqual([]);
    for (const status of ["waiting", "resolved", "escalated"] as const) expect(templatesFor({ category, status, priority: "normal" }, all)).toEqual([]);
  }
  expect(templatesFor({ category: "technical", status: "open", priority: "normal" }, TEMPLATES)).toEqual([]);
});

it("reads a reference back to its id, and nothing else", () => {
  expect(caseIdOf(`case_${HEX}`)).toBe(ID);
  for (const bad of ["", ID, HEX, `case_${ID}`, `case_${HEX}0`, `case_${HEX}\n`, `case_${HEX.toUpperCase()}`]) expect(caseIdOf(bad)).toBeNull();
});
