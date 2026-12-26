/** Reminders are on for this phone, and its browser has another address now than the one that the server knows. */
import type { AccountHandle } from "@/lib/device/account";
import { remindersRequest, turnOnHere } from "./phone";
import { forgetAddress } from "./this-phone";
import type { PhoneAnswer, RemindersAnswer } from "./types";

export async function renewAddress(h: AccountHandle, old: string): Promise<void> {
  const was = await remindersRequest<PhoneAnswer>(h, "/devices", "POST", { endpoint: old });
  // Gone from the list while others are on it: somebody turned this phone off from there, so it stays off.
  if (!was.here && was.others > 0) return forgetAddress(old);
  const { key } = await remindersRequest<RemindersAnswer>(h, "");
  if (!key) return;
  await turnOnHere(h, key, was.here ? was.words : null);
  if (was.here) await remindersRequest(h, "/devices", "DELETE", { endpoint: old, which: "this" });
}
