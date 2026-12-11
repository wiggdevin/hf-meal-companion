/**
 * Row builders for the saved-store tables (Phase 20 S6), split out of fixtures.ts so that file does
 * not grow. Same contract as the builders there: the row is returned, not inserted.
 */
import { randomUUID } from "node:crypto";
import type { Fixture } from "./fixtures";

type Builder = (owner: string) => Promise<Fixture>;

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
};
