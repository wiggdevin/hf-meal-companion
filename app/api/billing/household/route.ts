/**
 * GET  /api/billing/household — what the signed-in account may know about its household plan (`HouseholdView`).
 * POST /api/billing/household — one change: buy the plan, or invite, accept, leave, remove, withdraw. Answers the
 * new view, with the code of a new invitation this one time, or for "buy" the address of the payment page.
 */
import { z } from "zod";
import { privateNoStoreJson, runPrivateNoStore } from "@/app/api/_api-route-a";
import { householdPrice } from "@/lib/billing/config";
import { adminClient } from "@/lib/server/admin";
import { HttpError, requireUser } from "@/lib/server/auth";
import { startCheckout } from "@/lib/server/billing/checkout";
import { stripeProvider, type CheckoutProvider } from "@/lib/server/billing/stripe";
import { assertHouseholdOn, assertMayBuy, assertMayJoin, inviteToSeat, ownHousehold } from "@/lib/server/household/entitlements";
import { acceptInvitation } from "@/lib/server/household/members";
import { leaveHousehold, removeMember, withdrawInvitation } from "@/lib/server/household/revoke";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BODY_MAX_BYTES = 1_000;
/** Strict: a price, a number of seats or an account in the body is refused, not ignored. */
const Body = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("buy"), requestKey: z.uuid().transform((key) => key.toLowerCase()) }),
  z.strictObject({ action: z.literal("invite"), email: z.string().trim().max(254) }),
  z.strictObject({ action: z.literal("accept"), code: z.string().trim().min(1).max(100) }),
  z.strictObject({ action: z.literal("leave") }),
  z.strictObject({ action: z.literal("remove"), memberId: z.uuid() }),
  z.strictObject({ action: z.literal("withdraw"), invitationId: z.uuid() }),
]);
/** How often in ten minutes. */
const LIMIT = { buy: 20, invite: 20, accept: 10, leave: 20, remove: 20, withdraw: 20 } as const;

function configuredProvider(): CheckoutProvider {
  try {
    return stripeProvider();
  } catch (cause) {
    throw new HttpError(502, "provider_unavailable", "Checkout is not available right now. Try again.", { cause });
  }
}

export async function GET(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    // First of all: while households are off nothing is read, not even the session.
    assertHouseholdOn();
    const { userId } = await requireUser(req);
    await enforceRateLimit(`household-read:${userId}`, 60, 60);
    return privateNoStoreJson(await ownHousehold(adminClient(), userId));
  });
}

export async function POST(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    assertHouseholdOn();
    await enforceRateLimit(`household:pre:ip:${requestIp(req)}`, 60, 60);
    const { userId } = await requireUser(req);
    const body = await readJson(req, Body, BODY_MAX_BYTES).catch(() => {
      throw new HttpError(400, "invalid_request", "This request is not valid.");
    });
    await enforceRateLimit(`household-${body.action}:${userId}`, LIMIT[body.action], 600);
    const admin = adminClient();
    let code: string | undefined;
    switch (body.action) {
      case "buy": {
        const priceRef = householdPrice();
        if (priceRef === null) throw new HttpError(404, "not_available", "The household plan is not available.");
        await assertMayBuy(admin, userId);
        const { url } = await startCheckout({ admin, provider: configuredProvider(), now: () => new Date() },
          { userId, tier: "household", priceRef, requestKey: body.requestKey });
        return privateNoStoreJson({ url });
      }
      case "invite": code = (await inviteToSeat(admin, userId, body.email)).secret; break;
      case "accept": await assertMayJoin(admin, userId, configuredProvider); await acceptInvitation(admin, userId, body.code); break;
      case "leave": await leaveHousehold(admin, userId); break;
      case "remove": await removeMember(admin, userId, body.memberId); break;
      case "withdraw": await withdrawInvitation(admin, userId, body.invitationId); break;
    }
    return privateNoStoreJson({ household: await ownHousehold(admin, userId), ...(code === undefined ? {} : { code }) });
  });
}
