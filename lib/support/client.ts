/** The phone's side of /api/support/review. Online only: nothing of it is kept on the device. */
import { httpUserError, jsonInit, readBodyOrEmpty } from "@/lib/client-http";
import { accountFetch, accountHandle } from "@/lib/device/account";

export const SUPPORT_AGAIN = "That didn't work. Check your connection and try again.";
export async function askSupport<T>(query: string, body?: { id: string; closed: boolean }): Promise<T> {
  const h = accountHandle();
  const res = await accountFetch(h, `/api/support/review${query}`, body ? jsonInit("POST", body) : { cache: "no-store" }, { budget: "prefs" });
  const got = await readBodyOrEmpty<T & { error?: string; message?: string }>(h, res);
  if (res.ok && got) return got;
  throw new Error(httpUserError(res, "Messages", SUPPORT_AGAIN, { code: got?.error, message: got?.message }));
}
