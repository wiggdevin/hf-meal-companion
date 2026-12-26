/** Reminders are on for this phone, and its browser has another address now than the one that the server knows. */
import type { AccountHandle } from "@/lib/device/account";
import { remindersRequest, turnOnHere } from "./phone";
import { forgetAddress } from "./this-phone";
import type { PhoneAnswer, RemindersAnswer } from "./types";

export async function renewAddress(h: AccountHandle, old: string): Promise<void> {
  const was = await remindersRequest<PhoneAnswer>(h, "/devices", "POST", { endpoint: old });
  // Not on the list and not ended by the service either: somebody turned this phone off, here or from another one. It stays off.
  if (!was.here && !was.ended) return forgetAddress(old);
  const { key } = await remindersRequest<RemindersAnswer>(h, "");
  if (!key) return;
  await turnOnHere(h, key, was.words);
  await remindersRequest(h, "/devices", "DELETE", { endpoint: old, which: "this" });
}
