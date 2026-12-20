import { readFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { deleteSavedAreaById, eraseSavedAreasByKind, listSavedAreas, saveArea } from "@/lib/server/shopping-areas";
import { listHandoffSessions, recordHandoffSession } from "@/lib/server/shopping-handoff";
import { createPeriod, patchPeriod } from "@/lib/shopping/repository";
import { anonClient, createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";
const sql = (rel: string) => readFileSync(path.join(process.cwd(), "supabase/migrations", rel), "utf8");
const UP_SQL = sql("20270124090000_jados_shopping_modes_and_areas.sql");
const DOWN_SQL = sql("down/20270124090000_jados_shopping_modes_and_areas.down.sql");
const SHARED = ["set local lock_timeout = '3s';", "set local statement_timeout = '30s';",
  "JADOS 04a price_mode", "public.recipe_accept_preview(uuid,uuid,boolean)"];
describe("20270124090000_jados_shopping_modes_and_areas migration (static)", () => {
  it("enforces timeouts, zero anon grants, owner RLS, composite FK, price_mode, and non-receipt check", () => {
    for (const s of [...SHARED, "add column if not exists price_mode text not null default 'balanced'",
      "check (price_mode in ('save_money', 'balanced', 'premium'))", "create table if not exists public.shopping_saved_areas",
      "create table if not exists public.shopping_handoff_sessions", "and exists (",
      "is_order_receipt boolean not null default false check (is_order_receipt = false)",
      "foreign key (period_id, user_id)", "references public.shopping_periods (id, user_id)",
      "create index if not exists shopping_handoff_sessions_period_owner_idx",
      "on public.shopping_handoff_sessions (period_id, user_id)",
      "revoke all on table public.shopping_saved_areas from public, anon;",
      "revoke all on table public.shopping_handoff_sessions from public, anon;"]) expect(UP_SQL).toContain(s);
    expect(UP_SQL).not.toMatch(/grant\s+.+\s+to\s+.*\banon\b/i);
    for (const s of [...SHARED, "drop table if exists public.shopping_handoff_sessions;",
      "drop table if exists public.shopping_saved_areas;",
      "alter table public.shopping_periods drop column if exists price_mode;"]) expect(DOWN_SQL).toContain(s);
    expect(DOWN_SQL.indexOf("public.recipe_accept_preview(uuid,uuid,boolean)"))
      .toBeLessThan(DOWN_SQL.indexOf("alter table public.shopping_periods drop column if exists price_mode;"));
  });
});
describe.skipIf(!HAS_BRANCH)("shopping modes, saved areas, and handoff sessions on live DB", () => {
  let a: { client: SupabaseClient; userId: string };
  let b: { client: SupabaseClient; userId: string };
  let admin: SupabaseClient;
  beforeAll(async () => {
    ({ a, b, admin } = await createTestUsers());
    const p = await admin.from("shopping_saved_areas").select("id").limit(1);
    expect(p.error, `20270124090000 migration missing or PostgREST schema stale: ${p.error?.message ?? ""}`).toBeNull();
  });
  beforeEach(async () => { await Promise.all([resetUser(a.userId), resetUser(b.userId)]); });
  afterAll(async () => { await Promise.all([resetUser(a.userId), resetUser(b.userId)]); });
  it("persists price_mode and isolates home/travel areas and handoff sessions by RLS", async () => {
    const p = await createPeriod(a.client, a.userId, { startDate: "2026-12-14", endDate: "2026-12-20",
      timezone: "UTC", people: 2, mealCoverage: ["dinner"], mode: "balanced", priceMode: "save_money",
      effort: "standard", maxActiveMinutes: null, variety: "balanced", budgetAmount: 80, currency: "USD",
      locale: "94107", lockMode: "none" }, randomUUID());
    const patched = await patchPeriod(a.client, a.userId, p.id, p.revision, randomUUID(), { priceMode: "premium" });
    expect([p.priceMode, patched.priceMode]).toEqual(["save_money", "premium"]);
    const home = await saveArea(a.client, a.userId, { kind: "home", label: "Home", query: "94107", lat: 37.7641, lng: -122.3931 });
    const travel = await saveArea(a.client, a.userId, { kind: "travel", label: "Denver Trip", query: "80202" });
    expect([home.lat, home.lng, (await listSavedAreas(a.client, a.userId)).map((r) => r.id).sort(),
      await listSavedAreas(b.client, a.userId)]).toEqual([37.76, -122.39, [home.id, travel.id].sort(), []]);
    expect((await anonClient().from("shopping_saved_areas").select("id")).error).not.toBeNull();
    await eraseSavedAreasByKind(a.client, a.userId, "travel");
    expect((await listSavedAreas(a.client, a.userId)).map((r) => r.id)).toEqual([home.id]);
    await deleteSavedAreaById(a.client, a.userId, home.id);
    expect(await listSavedAreas(a.client, a.userId)).toEqual([]);
    const session = await recordHandoffSession(a.client, { userId: a.userId, periodId: p.id,
      retailerKey: "instacart_handoff", storePlaceId: null, channel: "pickup", matchedCount: 3, uncoveredCount: 1 });
    expect([session.isOrderReceipt, (await listHandoffSessions(a.client, a.userId, p.id)).map((s) => s.id),
      await listHandoffSessions(b.client, a.userId, p.id)]).toEqual([false, [session.id], []]);
    const row = (user_id: string, is_order_receipt = false) => ({ user_id, period_id: p.id,
      retailer_key: "instacart_handoff", channel: "pickup", matched_count: 1, uncovered_count: 0, is_order_receipt });
    for (const [db, payload] of [[b.client, row(b.userId)], [admin, row(b.userId)], [admin, row(a.userId, true)]] as const) {
      expect((await db.from("shopping_handoff_sessions").insert(payload)).error).not.toBeNull();
    }
  });
});
