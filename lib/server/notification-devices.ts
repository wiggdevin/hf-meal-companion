/** The phones that get the reminders of an account (docs/specs/reminders.md). Whoever has the address of one and its keys can send to it, so only the server reads them. */
import { ECDH } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { PhoneAnswer } from "@/lib/reminders/types";
import { ok } from "@/lib/server/training-shared";

const UNAVAILABLE = "Reminders are not available yet.";
export const DEVICE_REQUEST_BYTES = 4 * 1024;
/** The services behind Chrome and its kin, Safari, Firefox and Edge. This server calls the address later, so it calls nobody else. */
const SERVICES = /^(?:fcm\.googleapis\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
export function isServiceAddress(address: string): boolean {
  try {
    const url = new URL(address);
    return url.href === address && url.protocol === "https:" && SERVICES.test(url.host) && !url.username && !url.password;
  } catch { return false; }
}
/** 65 bytes that are a point of the curve P-256. With anything else no message can be locked. */
const isPublicKey = (key: string): boolean => {
  try { return /^[A-Za-z0-9_-]{87}$/.test(key) && ECDH.convertKey(key, "prime256v1", "base64url", "base64url", "uncompressed") === key; } catch { return false; }
};
const endpoint = z.string().max(1_000).refine(isServiceAddress, "no service that sends to phones");
export const deviceSchema = z.strictObject({
  endpoint, p256dh: z.string().refine(isPublicKey, "no key"), auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  /** Their words on the lock screen: yes, no, or as it was. */
  words: z.boolean().nullable(),
});
/** `null`: this browser has no address. */
export const lookSchema = z.strictObject({ endpoint: endpoint.nullable() });
export const removeSchema = z.strictObject({ endpoint: endpoint.nullable(), /** This phone, or all the others. */ which: z.enum(["this", "others"]) });

/** Is this browser one of the account, does it show their words, and how many others are there? One whose address has ended gets nothing, so it does not count. */
export async function lookAtDevices(admin: SupabaseClient, userId: string, address: string | null): Promise<PhoneAnswer> {
  const rows = (ok(await admin.from("notification_devices").select("endpoint, show_words, gone_at").eq("user_id", userId).limit(50), "notification devices read", UNAVAILABLE) ?? []) as unknown as { endpoint: string; show_words: boolean; gone_at: string | null }[];
  const here = rows.find((row) => row.endpoint === address), ended = Boolean(here?.gone_at);
  return { here: here !== undefined && !ended, words: here?.show_words ?? false, others: rows.filter((row) => row !== here && !row.gone_at).length, ...(ended && { ended }) };
}
export async function saveDevice(admin: SupabaseClient, userId: string, d: z.output<typeof deviceSchema>): Promise<void> {
  ok(await admin.rpc("notification_device_save", { p_user_id: userId, p_endpoint: d.endpoint, p_p256dh: d.p256dh, p_auth: d.auth, p_show_words: d.words }), "notification device save", UNAVAILABLE, true);
}
export async function removeDevices(admin: SupabaseClient, userId: string, { endpoint: address, which }: z.output<typeof removeSchema>): Promise<void> {
  if (which === "this" && address === null) return;
  const mine = admin.from("notification_devices").delete().eq("user_id", userId);
  ok(await (address === null ? mine : which === "this" ? mine.eq("endpoint", address) : mine.neq("endpoint", address)), "notification device delete", UNAVAILABLE);
}
