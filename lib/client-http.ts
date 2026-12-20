import { accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { formatUserError } from "@/lib/errors/user-message";
export const jsonInit = (
  method: string, body: unknown, extra: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {},
): RequestInit => ({
  method, ...extra,
  headers: { "content-type": "application/json", ...extra.headers },
  body: JSON.stringify(body),
});
export async function readBodyOrEmpty<T = { error?: unknown; message?: unknown; retryAfterSeconds?: unknown }>(
  h: AccountHandle, res: Response,
): Promise<T | null> {
  try { return await accountJson<T>(h, res); }
  catch (e) { rethrowAccountChanged(e); return null; }
}
export const httpUserError = (
  res: Response, subject: string, fallback: string,
  detail: { code?: string | null; message?: string | null; retryAfterSeconds?: number | null } = {},
): string => formatUserError({
  status: res.status, code: detail.code, message: detail.message,
  retryAfterSeconds: detail.retryAfterSeconds,
  retryAfterHeader: res.headers.get("retry-after"), subject, fallback,
});
