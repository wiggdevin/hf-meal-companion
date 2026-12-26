/** Household access through the server functions and through each account's own session (canary). */
import "./local-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { requireUser } from "@/lib/server/auth";
import { hasPaidFeature } from "@/lib/server/billing/entitlements";
import { HOUSEHOLD_RESOURCES, grantAccess, listGrants, mayView } from "@/lib/server/household/grants";
import { HOUSEHOLD_SEATS, acceptInvitation, inviteMember, readHousehold, startHousehold } from "@/lib/server/household/members";
import { leaveHousehold, removeMember, revokeAccess, withdrawInvitation } from "@/lib/server/household/revoke";
import { LOCAL_READY, adminClient, authReq, mustInsert, setLocalPublicEnv, type LocalAccount } from "./_admin-canary-helpers";
import { createAccountPool } from "./_admin-helpers";

const DAY = "2040-03-01";
const PRIVATE = ["plan_days", "health_samples", "coach_threads", "billing_entitlements"] as const;
const TABLES = ["households", "household_members", "household_invitations", "household_grants", "household_grant_log"] as const;

describe.skipIf(!LOCAL_READY)("household access (canary)", () => {
  const pool = createAccountPool("household");
  let admin: SupabaseClient;
  /** a organizes and pays, b and c are members, d is unrelated. */
  let [a, b, c, d] = [] as unknown as [LocalAccount, LocalAccount, LocalAccount, LocalAccount];
  const emailOf = async (who: LocalAccount) => (await admin.auth.admin.getUserById(who.id)).data.user!.email!;
  const join = async (who: LocalAccount) => {
    await acceptInvitation(admin, who.id, (await inviteMember(admin, a.id, await emailOf(who))).secret);
  };
  /** The id the session gives now, as a route would read it. */
  const session = async (who: LocalAccount) => (await requireUser(authReq(who, "/api/x"))).userId;
  const views = async (viewer: LocalAccount, owner: LocalAccount) => {
    const id = await session(viewer);
    return Promise.all(HOUSEHOLD_RESOURCES.map((r) => mayView(admin, id, owner.id, r)));
  };
  /** Rows of `owner` that `who` can read with their own session, past every function. */
  const direct = async (who: LocalAccount, owner: LocalAccount) => {
    const found: string[] = [];
    for (const t of PRIVATE) if ((await who.client.from(t).select("user_id").eq("user_id", owner.id)).data?.length) found.push(t);
    return found;
  };

  beforeAll(async () => {
    vi.stubEnv("MEMBERSHIP_ENABLED", "1"); vi.stubEnv("VERCEL_ENV", "development");
    setLocalPublicEnv(); admin = adminClient();
    [a, b, c, d] = await Promise.all(["a", "b", "c", "d"].map((n) => pool.create(n))) as [LocalAccount, LocalAccount, LocalAccount, LocalAccount];
    for (const who of [a, b]) {
      const source = await mustInsert<{ id: string }>("health_sources", { user_id: who.id, kind: "manual", device_label: "Scale" }, admin);
      await mustInsert("health_samples", { user_id: who.id, source_id: source.id, type: "body_mass", unit: "kg", value: 70, tz: "UTC",
        start_time: `${DAY}T12:00:00Z`, end_time: `${DAY}T12:00:00Z` }, admin);
      await mustInsert("plan_days", { user_id: who.id, local_date: DAY }, admin);
      await mustInsert("coach_threads", { user_id: who.id }, admin);
    }
    await mustInsert("billing_entitlements", { user_id: a.id, feature: "shared_planning", source_ref: crypto.randomUUID(), mode: "test",
      source_kind: "grant", valid_from: "2020-01-01T00:00:00Z" }, admin);
  });
  beforeEach(async () => {
    for (const who of [a, b, c, d]) await admin.from("household_members").delete().eq("user_id", who.id);
    await admin.from("households").delete().in("organizer_id", [a.id, b.id, c.id, d.id]);
    await startHousehold(admin, a.id);
    await join(b);
    await join(c);
  });
  afterAll(async () => { await pool.cleanup(); vi.unstubAllEnvs(); });

  it("belonging, organizing and paying give nothing", async () => {
    for (const [viewer, owner] of [[a, b], [b, a], [b, c]] as const) {
      expect(await views(viewer, owner)).toEqual([false, false]);
      expect(await direct(viewer, owner)).toEqual([]);
    }
    expect([await hasPaidFeature(admin, a.id, "shared_planning"), await hasPaidFeature(admin, b.id, "shared_planning")]).toEqual([true, false]);
    // The control: each one does have these rows.
    expect(await direct(b, b)).toEqual(["plan_days", "health_samples", "coach_threads"]);
  });

  it("a grant opens one thing, one way, for one person, and the owner takes it back at once", async () => {
    await grantAccess(admin, b.id, c.id, "meal_plan");
    await grantAccess(admin, b.id, c.id, "meal_plan");
    expect([await views(c, b), await views(b, c), await views(a, b), await views(d, b)])
      .toEqual([[true, false], [false, false], [false, false], [false, false]]);
    // The tables themselves stay closed: only the server's check opens anything.
    expect(await direct(c, b)).toEqual([]);
    expect(await listGrants(admin, b.id)).toEqual({ given: [{ viewerId: c.id, resource: "meal_plan" }], received: [] });
    expect(await listGrants(admin, a.id)).toEqual({ given: [], received: [] });

    // Neither the viewer nor the organizer can end or widen it in the owner's name.
    await revokeAccess(admin, a.id, c.id);
    await revokeAccess(admin, c.id, b.id);
    expect(await views(c, b)).toEqual([true, false]);
    await grantAccess(admin, b.id, c.id, "shopping_list");
    await revokeAccess(admin, b.id, c.id, "meal_plan");
    expect(await views(c, b)).toEqual([false, true]);
    await revokeAccess(admin, b.id, c.id);
    expect(await views(c, b)).toEqual([false, false]);
  });

  it("an unrelated person gets nothing and can be given nothing", async () => {
    await expect(grantAccess(admin, b.id, d.id, "meal_plan")).rejects.toMatchObject({ status: 404, code: "not_member" });
    await expect(grantAccess(admin, d.id, b.id, "meal_plan")).rejects.toMatchObject({ status: 404, code: "not_member" });
    await expect(removeMember(admin, d.id, b.id)).rejects.toMatchObject({ status: 404 });
    await expect(leaveHousehold(admin, d.id)).rejects.toMatchObject({ status: 404 });
    expect([await readHousehold(admin, d.id), await direct(d, b)]).toEqual([null, []]);
  });

  it.each(["removed", "left"] as const)("a member who was %s has nothing left, with a session from before", async (how) => {
    for (const [owner, viewer] of [[a, b], [b, a], [b, c]] as const) await grantAccess(admin, owner.id, viewer.id, "meal_plan");
    const old = b.cookie;
    expect(await views(b, a)).toEqual([true, false]);

    if (how === "removed") await removeMember(admin, a.id, b.id); else expect(await leaveHousehold(admin, b.id)).toBe("left");

    expect(b.cookie).toBe(old);
    expect(await session(b)).toBe(b.id); // Still signed in.
    expect([await views(b, a), await views(a, b), await views(c, b)]).toEqual([[false, false], [false, false], [false, false]]);
    expect([await readHousehold(admin, b.id), await direct(b, a)]).toEqual([null, []]);
    await expect(grantAccess(admin, a.id, b.id, "meal_plan")).rejects.toMatchObject({ code: "not_member" });
    await join(b);
    expect(await views(b, a)).toEqual([false, false]);
  });

  it("the organizer leaving closes it for everybody", async () => {
    await grantAccess(admin, b.id, c.id, "meal_plan");
    expect(await leaveHousehold(admin, a.id)).toBe("closed");
    expect([await views(c, b), await readHousehold(admin, b.id)]).toEqual([[false, false], null]);
  });

  it("no session reads, writes or calls anything of a household, its own included", async () => {
    await grantAccess(admin, a.id, b.id, "meal_plan");
    const { id } = (await readHousehold(admin, b.id))!;
    for (const who of [a, b, d]) {
      for (const t of TABLES) expect((await who.client.from(t).select("*").limit(1)).error?.code, t).toBe("42501");
      for (const r of [
        await who.client.from("household_members").insert({ household_id: id, user_id: who.id }),
        await who.client.from("household_grants").insert({ household_id: id, owner_id: a.id, viewer_id: who.id, resource: "shopping_list" }),
        await who.client.from("household_grants").delete().eq("owner_id", a.id),
        await who.client.rpc("household_create", { p_user_id: who.id }),
        await who.client.rpc("household_invite", { p_organizer_id: a.id, p_secret_hash: "0".repeat(64), p_seats: 6 }),
        await who.client.rpc("household_accept", { p_user_id: who.id, p_secret_hash: "0".repeat(64), p_seats: 6 }),
        await who.client.rpc("household_leave", { p_user_id: b.id }),
        await who.client.rpc("household_remove", { p_organizer_id: a.id, p_member_id: b.id }),
      ]) expect(r.error?.code).toBe("42501");
    }
    expect(await views(b, a)).toEqual([true, false]);
  });

  it("an invitation is for one address, once, and can be withdrawn", async () => {
    const mine = await inviteMember(admin, a.id, ` ${(await emailOf(d)).toUpperCase()} `);
    await leaveHousehold(admin, c.id);
    const refused = { status: 404, code: "invite_unusable" };
    await expect(acceptInvitation(admin, c.id, mine.secret)).rejects.toMatchObject(refused);
    await expect(acceptInvitation(admin, d.id, `${mine.secret}x`)).rejects.toMatchObject(refused);
    // Nothing stored gives the address or the secret away, and only the organizer sees that it is open.
    const { data } = await admin.from("household_invitations").select("*").eq("id", mine.id).single();
    expect(Object.keys(data!).sort()).toEqual(["created_at", "expires_at", "household_id", "id", "secret_hash"]);
    expect(JSON.stringify(data)).not.toContain(mine.secret);
    expect((await readHousehold(admin, a.id))!.invitations).toEqual([{ id: mine.id, expiresAt: mine.expiresAt }]);
    expect((await readHousehold(admin, b.id))!.invitations).toEqual([]);
    await acceptInvitation(admin, d.id, mine.secret);
    await leaveHousehold(admin, d.id);
    await expect(acceptInvitation(admin, d.id, mine.secret)).rejects.toMatchObject(refused);

    const other = await inviteMember(admin, a.id, await emailOf(d));
    await expect(withdrawInvitation(admin, b.id, other.id)).rejects.toMatchObject({ status: 403 });
    await withdrawInvitation(admin, a.id, other.id);
    await expect(acceptInvitation(admin, d.id, other.secret)).rejects.toMatchObject(refused);
  });

  it("an address that is not confirmed cannot accept", async () => {
    const email = `household-open-${crypto.randomUUID()}@example.test`;
    const made = await admin.auth.admin.createUser({ email, password: crypto.randomUUID(), email_confirm: false });
    pool.ids.push(made.data.user!.id);
    const { secret } = await inviteMember(admin, a.id, email);
    await expect(acceptInvitation(admin, made.data.user!.id, secret)).rejects.toMatchObject({ code: "invite_unusable" });
  });

  it("an account that is gone cannot accept", async () => {
    const { secret } = await inviteMember(admin, a.id, "x@example.test");
    await expect(acceptInvitation(admin, crypto.randomUUID(), secret)).rejects.toMatchObject({ status: 404, code: "invite_unusable" });
  });

  it("only the organizer invites and removes, within the seats, and nobody joins two", async () => {
    await expect(inviteMember(admin, b.id, "x@example.test")).rejects.toMatchObject({ status: 403, code: "not_organizer" });
    await expect(removeMember(admin, b.id, c.id)).rejects.toMatchObject({ status: 404 });
    for (const seats of [3, 0, Number.NaN]) {
      await expect(inviteMember(admin, a.id, "x@example.test", seats)).rejects.toMatchObject({ code: "household_full" });
    }
    for (let n = 3; n < HOUSEHOLD_SEATS; n += 1) await inviteMember(admin, a.id, "x@example.test", 99);
    await expect(inviteMember(admin, a.id, "x@example.test", 99)).rejects.toMatchObject({ code: "household_full" });
    await expect(startHousehold(admin, b.id)).rejects.toMatchObject({ status: 409, code: "already_in_household" });
  });
});
