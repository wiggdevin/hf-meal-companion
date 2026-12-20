import { randomUUID } from "node:crypto";
import { adminClient } from "../helpers/supabase";
import type { Fixture } from "./fixtures";

type Builder = (owner: string) => Promise<Fixture>;
const mk = (table: string, match: Record<string, unknown>, row: Record<string, unknown>, touch: Record<string, unknown>): Fixture =>
  ({ table, row: { ...match, ...row }, match, touch: () => touch });
async function seedPeriod(user_id: string): Promise<string> {
  const id = randomUUID();
  const { error } = await adminClient().from("shopping_periods").insert({ id, user_id, start_date: "2040-02-01",
    end_date: "2040-02-07", timezone: "UTC", people: 1, mode: "balanced", effort: "standard", variety: "balanced" });
  if (error) throw new Error(`seed shopping_periods: ${error.message}`);
  return id;
}
export const storeFixtures: Record<string, Builder> = {
  user_stores: async (o) => mk("user_stores", { user_id: o, place_id: `tenancy-${randomUUID()}` },
    { name: "Tenancy market" }, { name: "Tenancy market 2" }),
  user_store_tombstones: async (o) => mk("user_store_tombstones", { user_id: o, place_id: `tenancy-${randomUUID()}` },
    { rev: 3 }, { rev: 4 }), shopping_saved_areas: async (o) => mk("shopping_saved_areas", { user_id: o, id: randomUUID() },
    { kind: "home", label: "Home ZIP", query: "94107", lat: 37.76, lng: -122.39 }, { label: "Updated Home ZIP" }),
  shopping_handoff_sessions: async (o) => mk("shopping_handoff_sessions", { user_id: o, id: randomUUID() },
    { period_id: await seedPeriod(o), retailer_key: "instacart_handoff", store_place_id: null,
      channel: "pickup", matched_count: 2, uncovered_count: 1, is_order_receipt: false }, { channel: "delivery" }), };
