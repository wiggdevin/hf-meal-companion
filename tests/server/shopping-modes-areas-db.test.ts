import { readFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  deleteSavedAreaById,
  eraseSavedAreasByKind,
  listSavedAreas,
  saveArea,
} from "@/lib/server/shopping-areas";
import { listHandoffSessions, recordHandoffSession } from "@/lib/server/shopping-handoff";
import { createPeriod, patchPeriod } from "@/lib/shopping/repository";
import { anonClient, createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";

const UP_SQL = readFileSync(
  path.join(process.cwd(), "supabase/migrations/20270124090000_jados_shopping_modes_and_areas.sql"),
  "utf8",
);
const DOWN_SQL = readFileSync(
  path.join(process.cwd(), "supabase/migrations/down/20270124090000_jados_shopping_modes_and_areas.down.sql"),
  "utf8",
);

describe("20270124090000_jados_shopping_modes_and_areas migration (static)", () => {
  it("enforces lock/statement timeouts, zero anon grants, owner RLS, composite owner FK, recipe_accept_preview price_mode, and non-receipt check", () => {
    expect(UP_SQL).toContain("set local lock_timeout = '3s';");
    expect(UP_SQL).toContain("set local statement_timeout = '30s';");
    expect(UP_SQL).toContain("add column if not exists price_mode text not null default 'balanced'");
    expect(UP_SQL).toContain("check (price_mode in ('save_money', 'balanced', 'premium'))");
    expect(UP_SQL).toContain("JADOS 04a price_mode");
    expect(UP_SQL).toContain("public.recipe_accept_preview(uuid,uuid,boolean)");
    expect(UP_SQL).toContain("create table if not exists public.shopping_saved_areas");
    expect(UP_SQL).toContain("create table if not exists public.shopping_handoff_sessions");
    expect(UP_SQL).toContain("is_order_receipt boolean not null default false check (is_order_receipt = false)");
    expect(UP_SQL).toContain("foreign key (period_id, user_id)");
    expect(UP_SQL).toContain("references public.shopping_periods (id, user_id)");
    expect(UP_SQL).toContain("create index if not exists shopping_handoff_sessions_period_owner_idx");
    expect(UP_SQL).toContain("on public.shopping_handoff_sessions (period_id, user_id)");
    expect(UP_SQL).toContain("and exists (");
    expect(UP_SQL).toContain("revoke all on table public.shopping_saved_areas from public, anon;");
    expect(UP_SQL).toContain("revoke all on table public.shopping_handoff_sessions from public, anon;");
    expect(UP_SQL).not.toMatch(/grant\s+.+\s+to\s+.*\banon\b/i);
  });

  it("has a matching down script reverting recipe_accept_preview and dropping the new tables and price_mode column cleanly", () => {
    expect(DOWN_SQL).toContain("set local lock_timeout = '3s';");
    expect(DOWN_SQL).toContain("set local statement_timeout = '30s';");
    expect(DOWN_SQL).toContain("JADOS 04a price_mode");
    expect(DOWN_SQL).toContain("public.recipe_accept_preview(uuid,uuid,boolean)");
    expect(DOWN_SQL).toContain("drop table if exists public.shopping_handoff_sessions;");
    expect(DOWN_SQL).toContain("drop table if exists public.shopping_saved_areas;");
    expect(DOWN_SQL).toContain("alter table public.shopping_periods drop column if exists price_mode;");
    expect(DOWN_SQL.indexOf("public.recipe_accept_preview(uuid,uuid,boolean)")).toBeLessThan(
      DOWN_SQL.indexOf("alter table public.shopping_periods drop column if exists price_mode;"),
    );
  });
});

describe.skipIf(!HAS_BRANCH)("shopping modes, saved areas, and handoff sessions on live DB", () => {
  let a: { client: SupabaseClient; userId: string };
  let b: { client: SupabaseClient; userId: string };
  let admin: SupabaseClient;
  let migrationApplied = false;

  beforeAll(async () => {
    ({ a, b, admin } = await createTestUsers());
    const probe = await admin.from("shopping_saved_areas").select("id").limit(1);
    migrationApplied = !probe.error;
  });

  beforeEach(async () => {
    if (!migrationApplied) return;
    await resetUser(a.userId);
    await resetUser(b.userId);
  });

  afterAll(async () => {
    if (!migrationApplied) return;
    await resetUser(a.userId);
    await resetUser(b.userId);
  });

  it("persists price_mode on shopping_periods and isolates home/travel areas and handoff sessions by RLS", async () => {
    if (!migrationApplied) return;

    const period = await createPeriod(
      a.client,
      a.userId,
      {
        startDate: "2026-12-14",
        endDate: "2026-12-20",
        timezone: "UTC",
        people: 2,
        mealCoverage: ["dinner"],
        mode: "balanced",
        priceMode: "save_money",
        effort: "standard",
        maxActiveMinutes: null,
        variety: "balanced",
        budgetAmount: 80,
        currency: "USD",
        locale: "94107",
        lockMode: "none",
      },
      randomUUID(),
    );
    expect(period.priceMode).toBe("save_money");

    const updated = await patchPeriod(a.client, a.userId, period.id, period.revision, randomUUID(), {
      priceMode: "premium",
    });
    expect(updated.priceMode).toBe("premium");

    const home = await saveArea(a.client, a.userId, {
      kind: "home",
      label: "Home",
      query: "94107",
      lat: 37.7641,
      lng: -122.3931,
    });
    const travel = await saveArea(a.client, a.userId, {
      kind: "travel",
      label: "Denver Trip",
      query: "80202",
    });
    expect(home.lat).toBe(37.76);
    expect(home.lng).toBe(-122.39);
    expect((await listSavedAreas(a.client, a.userId)).map((r) => r.id).sort()).toEqual(
      [home.id, travel.id].sort(),
    );

    // Cross-user isolation & zero anon access.
    expect(await listSavedAreas(b.client, a.userId)).toEqual([]);
    const anonAreas = await anonClient().from("shopping_saved_areas").select("id");
    expect(anonAreas.error).not.toBeNull();

    // Erase travel areas independently without removing home area.
    await eraseSavedAreasByKind(a.client, a.userId, "travel");
    expect((await listSavedAreas(a.client, a.userId)).map((r) => r.id)).toEqual([home.id]);
    await deleteSavedAreaById(a.client, a.userId, home.id);
    expect(await listSavedAreas(a.client, a.userId)).toEqual([]);

    // Handoff session records non-receipt audit row; DB rejects is_order_receipt = true.
    const session = await recordHandoffSession(a.client, {
      userId: a.userId,
      periodId: period.id,
      retailerKey: "instacart_handoff",
      storePlaceId: null,
      channel: "pickup",
      matchedCount: 3,
      uncoveredCount: 1,
    });
    expect(session.isOrderReceipt).toBe(false);
    expect((await listHandoffSessions(a.client, a.userId, period.id)).map((s) => s.id)).toEqual([session.id]);
    expect(await listHandoffSessions(b.client, a.userId, period.id)).toEqual([]);

    // Cross-user composite FK guard: user B (and even service_role) cannot reference user A's period_id.
    const crossUserUserWrite = await b.client.from("shopping_handoff_sessions").insert({
      user_id: b.userId,
      period_id: period.id,
      retailer_key: "instacart_handoff",
      channel: "pickup",
      matched_count: 1,
      uncovered_count: 0,
      is_order_receipt: false,
    });
    expect(crossUserUserWrite.error).not.toBeNull();

    const crossUserAdminWrite = await admin.from("shopping_handoff_sessions").insert({
      user_id: b.userId,
      period_id: period.id,
      retailer_key: "instacart_handoff",
      channel: "pickup",
      matched_count: 1,
      uncovered_count: 0,
      is_order_receipt: false,
    });
    expect(crossUserAdminWrite.error).not.toBeNull();

    const badReceipt = await admin.from("shopping_handoff_sessions").insert({
      user_id: a.userId,
      period_id: period.id,
      retailer_key: "instacart_handoff",
      channel: "pickup",
      matched_count: 1,
      uncovered_count: 0,
      is_order_receipt: true,
    });
    expect(badReceipt.error).not.toBeNull();
  });
});
