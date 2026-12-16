/**
 * Row builders for the saved-store tables (Phase 20 S6), split out of fixtures.ts so that file does
 * not grow. Same contract as the builders there: the row is returned, not inserted.
 */
import { randomUUID } from "node:crypto";
import { adminClient } from "../helpers/supabase";
import type { Fixture } from "./fixtures";

type Builder = (owner: string) => Promise<Fixture>;

async function seedPeriod(owner: string): Promise<string> {
  const id = randomUUID();
  const { error } = await adminClient().from("shopping_periods").insert({
    id,
    user_id: owner,
    start_date: "2040-02-01",
    end_date: "2040-02-07",
    timezone: "UTC",
    people: 1,
    mode: "balanced",
    effort: "standard",
    variety: "balanced",
  });
  if (error) throw new Error(`seed shopping_periods: ${error.message}`);
  return id;
}

export const storeFixtures: Record<string, Builder> = {
  // Owner select only; written by the gated /api/shopping/stores routes (service_role).
  user_stores: async (owner) => {
    const key = { user_id: owner, place_id: `tenancy-${randomUUID()}` };
    return { table: "user_stores", row: { ...key, name: "Tenancy market" },
      match: key, touch: () => ({ name: "Tenancy market 2" }) };
  },
  // No signed-in access at all; written by the user_stores_tombstone trigger, read by the import.
  user_store_tombstones: async (owner) => {
    const key = { user_id: owner, place_id: `tenancy-${randomUUID()}` };
    return { table: "user_store_tombstones", row: { ...key, rev: 3 },
      match: key, touch: () => ({ rev: 4 }) };
  },
  // JADOS 04a/A4: owner-only saved home/travel areas.
  shopping_saved_areas: async (owner) => {
    const key = { user_id: owner, id: randomUUID() };
    return {
      table: "shopping_saved_areas",
      row: { ...key, kind: "home", label: "Home ZIP", query: "94107", lat: 37.76, lng: -122.39 },
      match: key,
      touch: () => ({ label: "Updated Home ZIP" }),
    };
  },
  // JADOS 04b: owner-only non-receipt retailer handoff audit rows (select, insert, delete).
  shopping_handoff_sessions: async (owner) => {
    const key = { user_id: owner, id: randomUUID() };
    const periodId = await seedPeriod(owner);
    return {
      table: "shopping_handoff_sessions",
      row: {
        ...key,
        period_id: periodId,
        retailer_key: "instacart_handoff",
        store_place_id: null,
        channel: "pickup",
        matched_count: 2,
        uncovered_count: 1,
        is_order_receipt: false,
      },
      match: key,
      touch: () => ({ channel: "delivery" }),
    };
  },
};
