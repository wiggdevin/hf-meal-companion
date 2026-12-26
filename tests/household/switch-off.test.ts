/** Households with membership off, and what an error may say. No database. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { grantAccess, listGrants, mayView } from "@/lib/server/household/grants";
import { acceptInvitation, householdIdOf, inviteMember, readHousehold, startHousehold } from "@/lib/server/household/members";
import { leaveHousehold, removeMember, revokeAccess, withdrawInvitation } from "@/lib/server/household/revoke";

/** Fails the test on any use. */
const untouched = new Proxy({}, { get: (_, name) => { throw new Error(`queried: ${String(name)}`); } }) as SupabaseClient;
const CALLS: [string, (admin: SupabaseClient) => Promise<unknown>][] = [
  ["householdIdOf", (d) => householdIdOf(d, "a")],
  ["startHousehold", (d) => startHousehold(d, "a")], ["readHousehold", (d) => readHousehold(d, "a")],
  ["inviteMember", (d) => inviteMember(d, "a", "b@example.test")], ["acceptInvitation", (d) => acceptInvitation(d, "b", "secret")],
  ["grantAccess", (d) => grantAccess(d, "a", "b", "meal_plan")], ["listGrants", (d) => listGrants(d, "a")],
  ["revokeAccess", (d) => revokeAccess(d, "a", "b")], ["leaveHousehold", (d) => leaveHousehold(d, "a")],
  ["removeMember", (d) => removeMember(d, "a", "b")], ["withdrawInvitation", (d) => withdrawInvitation(d, "a", "i")],
];

afterEach(() => vi.unstubAllEnvs());

describe.each([["off", "0", "development"], ["on in a preview", "1", "preview"]])("membership %s", (_, enabled, where) => {
  beforeEach(() => { vi.stubEnv("MEMBERSHIP_ENABLED", enabled); vi.stubEnv("VERCEL_ENV", where); });
  it.each(CALLS)("%s does not exist and queries nothing", async (_name, call) => {
    await expect(call(untouched)).rejects.toMatchObject({ status: 404, code: "not_available" });
  });
  it("nobody may view anything, without a query", async () => {
    expect(await mayView(untouched, "b", "a", "meal_plan")).toBe(false);
  });
});

describe("membership on", () => {
  beforeEach(() => { vi.stubEnv("MEMBERSHIP_ENABLED", "1"); vi.stubEnv("VERCEL_ENV", "development"); });

  it("a failed access read refuses and quotes nothing", async () => {
    const answer = { data: null, error: { code: "57014", message: "marker-7f3a@example.test" } };
    const query: Record<string, unknown> = { maybeSingle: async () => answer };
    query.select = query.eq = () => query;
    const failing = { from: () => query } as unknown as SupabaseClient;
    const error = await mayView(failing, "b", "a", "meal_plan").then(() => null, (e: Error) => e);
    expect(error).toMatchObject({ status: 500, cause: { code: "57014" } });
    expect(`${error!.message}${error!.stack}${JSON.stringify(error)}${JSON.stringify(error!.cause)}`).not.toContain("marker-7f3a");
  });

  it("refuses a kind that cannot be shared, sharing with oneself, a malformed address and an empty secret before any query", async () => {
    for (const kind of ["health", "messages", "spending"]) {
      expect(await mayView(untouched, "b", "a", kind as "meal_plan")).toBe(false);
      await expect(grantAccess(untouched, "a", "b", kind as "meal_plan")).rejects.toMatchObject({ status: 400 });
    }
    await expect(grantAccess(untouched, "a", "a", "meal_plan")).rejects.toMatchObject({ status: 400 });
    await expect(inviteMember(untouched, "a", "nobody")).rejects.toMatchObject({ status: 400 });
    await expect(acceptInvitation(untouched, "b", "")).rejects.toMatchObject({ code: "invite_unusable" });
  });
});
