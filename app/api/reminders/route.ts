/** The reminders that the signed-in person asked for: GET reads them, POST sets or changes one, DELETE `?id=` removes one. */
import { adminClient } from "@/lib/server/admin";
import { deleteReminder, readReminders, REMINDER_REQUEST_BYTES, reminderSchema, setReminder } from "@/lib/server/reminders";
import { remindersOn, vapidKeys } from "@/lib/server/vapid";
import { enforceRateLimit, HttpError, noStoreAll, parseUuid, readJson, requireUser } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const publicKey = () => vapidKeys()?.publicKey ?? null;
export const GET = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`reminders:read:${userId}`, 120, 60);
  return { key: publicKey(), reminders: await readReminders(client, userId) };
});
export const POST = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`reminders:write:${userId}`, 30, 60);
  if (!remindersOn()) throw new HttpError(404, "reminders_off", "Reminders cannot be sent yet.");
  const { status, nextAt } = await setReminder(adminClient(), userId, await readJson(req, reminderSchema, REMINDER_REQUEST_BYTES));
  return { status, nextAt, key: publicKey(), reminders: await readReminders(client, userId) };
});
export const DELETE = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`reminders:write:${userId}`, 30, 60);
  const removed = await deleteReminder(adminClient(), userId, parseUuid(new URL(req.url).searchParams.get("id") ?? "").toLowerCase());
  return { removed, key: publicKey(), reminders: await readReminders(client, userId) };
});
