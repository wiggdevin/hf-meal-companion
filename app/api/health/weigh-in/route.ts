/** POST/DELETE /api/health/weigh-in — logs or deletes the caller's manual weigh-in for a local day. */
import { z } from "zod";
import { lbToKg } from "@/lib/health/units";
import { adminClient } from "@/lib/server/admin";
import { HttpError, requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { noContent, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const envelope = z.object({
  localDate: z.string().regex(LOCAL_DATE),
  tz: z.string().min(1).max(64),
  lb: z.number().finite().positive(),
  /** Undo: the pounds that may be replaced, null for a day without a weigh-in. */
  over: z.array(z.number().finite().positive().nullable()).min(1).max(3).optional(),
});

// Named RPC raises map to 422 (permanent refusal); anything else stays 500 so clients retry.
const REFUSALS: Record<string, string> = {
  weight_out_of_range: "That weight looks wrong. Check it and try again.",
  future_date: "That day has not happened yet.",
  bad_tz: "Could not read your time zone.",
  bad_weigh_in: "Could not save that weight.",
};

/** The one row that a typed weight has for a day. */
const manualOf = (userId: string, date: string) => ({ user_id: userId, type: "body_mass", device_label: "manual", vendor_sample_id: `manual:${date}` });
const changed = () => new HttpError(409, "weight_changed", "Your weight has changed since.");
/** The kilograms that a day has now, null without a weigh-in. */
async function manualKg(userId: string, date: string): Promise<number | null> {
  const { data, error } = await adminClient().from("health_samples").select("value").match(manualOf(userId, date)).limit(1);
  if (error) throw new Error(`read health weigh-in: ${error.message}`);
  return data?.length ? Number(data[0].value) : null;
}
/** The check and the write are one statement, so a weight that another phone logs in between stays. Only an empty day (null) is read first and written after. */
async function replaceSeen(userId: string, date: string, kg: number, over: (number | null)[]) {
  if (kg < 20 || kg > 400) throw new HttpError(422, "invalid", REFUSALS.weight_out_of_range); // As health_weigh_in does.
  const { data, error } = await adminClient().from("health_samples").update({ value: kg, received_at: new Date().toISOString() })
    .match(manualOf(userId, date)).in("value", over.flatMap((lb) => (lb === null ? [] : [lbToKg(lb)]))).select("id");
  if (error) throw new Error(`replace health weigh-in: ${error.message}`);
  if (data?.length) return { kg, sampleId: data[0].id as string };
  if (!over.includes(null) || await manualKg(userId, date) !== null) throw changed();
  return null;
}

async function authorized(req: Request) {
  await enforceRateLimit(`health:weigh-in:ip:${requestIp(req)}`, 60, 60);
  const auth = await requireUser(req);
  await enforceRateLimit(`health:weigh-in:user:${auth.userId}`, 60, 60);
  return auth;
}

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    const { client, userId } = await authorized(req);
    const { localDate, tz, lb, over } = await readJson(req, envelope, 8 * 1024);
    const replaced = over ? await replaceSeen(userId, localDate, lbToKg(lb), over) : null;
    if (replaced) return Response.json(replaced);
    // For Undo: this can be a weight from another phone, which the asking phone does not have. A weigh-in is saved without it too.
    const replacedKg = over ? undefined : await manualKg(userId, localDate).catch(() => undefined);
    const { data, error } = await client.rpc("health_weigh_in", { p_local_date: localDate, p_tz: tz, p_kg: lbToKg(lb) });
    if (error) {
      const raise = Object.keys(REFUSALS).find((name) => error.message.includes(name));
      throw raise ? new HttpError(422, "invalid", REFUSALS[raise]) : new Error(`health_weigh_in: ${error.message}`);
    }
    const row = (data as { sample_id: string; kg: number }[] | null)?.[0];
    if (!row) throw new Error("health_weigh_in returned no row");
    return Response.json({ kg: Number(row.kg), sampleId: row.sample_id, ...(replacedKg === undefined ? {} : { replacedKg }) });
  });
}

export async function DELETE(req: Request): Promise<Response> {
  return runRoute(async () => {
    const { userId } = await authorized(req);
    const query = new URL(req.url).searchParams, date = query.get("date"), seen = query.get("lb"), lb = Number(seen);
    if (!date || !LOCAL_DATE.test(date)) throw new HttpError(400, "bad_request", "date must be YYYY-MM-DD.");
    if (seen !== null && !(lb > 0 && Number.isFinite(lb))) throw new HttpError(400, "bad_request", "lb must be a weight.");
    const all = adminClient().from("health_samples").delete().match(manualOf(userId, date));
    const { data, error } = await (seen === null ? all : all.eq("value", lbToKg(lb))).select("id");
    if (error) throw new Error(`delete health weigh-in: ${error.message}`);
    if (!data?.length && seen !== null && await manualKg(userId, date) !== null) throw changed();
    if (!data?.length) throw new HttpError(404, "not_found", "No weigh-in for that day.");
    return noContent();
  });
}
