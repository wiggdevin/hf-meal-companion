/** Which phones get the reminders of the signed-in person. POST asks about this one, PUT turns it on, DELETE turns this one or all the others off. The address of a phone stands in no URL, because URLs are written to logs. */
import { adminClient } from "@/lib/server/admin";
import { DEVICE_REQUEST_BYTES, deviceSchema, lookAtDevices, lookSchema, removeDevices, removeSchema, saveDevice } from "@/lib/server/notification-devices";
import { remindersOn } from "@/lib/server/vapid";
import { enforceRateLimit, HttpError, noStoreAll, readJson, requireUser } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = (req: Request) => noStoreAll(async () => {
  const { userId } = await requireUser(req);
  await enforceRateLimit(`reminders:devices:${userId}`, 60, 60);
  return lookAtDevices(adminClient(), userId, (await readJson(req, lookSchema, DEVICE_REQUEST_BYTES)).endpoint);
});
export const PUT = (req: Request) => noStoreAll(async () => {
  const { userId } = await requireUser(req);
  await enforceRateLimit(`reminders:devices:${userId}`, 60, 60);
  if (!remindersOn()) throw new HttpError(404, "reminders_off", "Reminders cannot be sent yet.");
  const device = await readJson(req, deviceSchema, DEVICE_REQUEST_BYTES), admin = adminClient();
  await saveDevice(admin, userId, device);
  return lookAtDevices(admin, userId, device.endpoint);
});
export const DELETE = (req: Request) => noStoreAll(async () => {
  const { userId } = await requireUser(req);
  await enforceRateLimit(`reminders:devices:${userId}`, 60, 60);
  const which = await readJson(req, removeSchema, DEVICE_REQUEST_BYTES), admin = adminClient();
  await removeDevices(admin, userId, which);
  return lookAtDevices(admin, userId, which.endpoint);
});
