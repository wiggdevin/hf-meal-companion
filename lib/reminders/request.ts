/** Asks the server about reminders (app/api/reminders). On its own, so that a page with only the list does not load what turns a phone on. */
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { formatUserError, parseRetryAfterHeader } from "@/lib/errors/user-message";
import { readErrorBody } from "@/lib/health/feature-off";

export class RequestRefused extends Error {
  constructor(message: string, public readonly status: number) { super(message); this.name = "RequestRefused"; }
}
export async function remindersRequest<T>(h: AccountHandle, path: string, method = "GET", body?: object): Promise<T> {
  const res = await accountFetch(h, `/api/reminders${path}`, { method, cache: "no-store", ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  if (res.ok) return accountJson<T>(h, res);
  const { code, message } = await readErrorBody(res);
  throw new RequestRefused(formatUserError({ status: res.status, code, message, retryAfterSeconds: parseRetryAfterHeader(res.headers.get("retry-after")), subject: "your reminders", fallback: "That did not work. Try again." }), res.status);
}
