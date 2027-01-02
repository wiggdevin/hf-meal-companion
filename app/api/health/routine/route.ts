import { requireUser, readJson, enforceRateLimit, noStoreAll } from "@/app/api/shopping/_route";
import { editSchema, snapshotSchema } from "@/lib/health-week/schema";
import { HttpError } from "@/lib/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const unavailable = () => new HttpError(503, "unavailable", "Your private routine is unavailable.");
const fields = "rev,snapshot,updated_at";
export const GET = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`health:routine:read:${userId}`, 120, 60);
  const { data, error } = await client.from("health_routines").select(fields).eq("user_id",userId).maybeSingle();
  if (error || (data && !snapshotSchema.nullable().safeParse(data.snapshot).success)) throw unavailable();
  if(data?.snapshot && new URL(req.url).searchParams.get("training")==="1"){
    const {name,start,days,nights,temporary,adjustment,workoutEdits}=data.snapshot;
    return {rev:data.rev,snapshot:{name,start,days,nights,temporary,adjustment,workoutEdits}};
  }
  return data ?? { rev: 0, snapshot: null };
});

export const POST = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`health:routine:write:${userId}`, 30, 60);
  const { baseRev, snapshot } = await readJson(req, editSchema, 360000);
  const row = { snapshot, rev: baseRev+1, updated_at: new Date().toISOString() };
  const table = client.from("health_routines");
  const change = baseRev === 0 ? table.insert({ ...row, user_id:userId })
    : table.update(row).eq("user_id",userId).eq("rev",baseRev);
  const { data, error } = await change.select(fields).maybeSingle();
  if (error && error.code !== "23505") throw unavailable();
  if (!data || error) throw new HttpError(409,"stale","Reload before changing your routine.");
  return data;
});
