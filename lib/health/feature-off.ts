/**
 * Reading a health route's error answer, with no other dependency: `lib/health/capability.ts` sits on
 * the tab bar's path and needs only this, not the whole health client.
 */

/**
 * The answer body the routes' `jsonError` sends: `{ error: <code>, message }`. Read once, never
 * thrown: a body that is not that shape (a proxy's HTML 503, an empty body) yields nulls.
 */
export async function readErrorBody(res: Response): Promise<{ code: string | null; message: string | null }> {
  try {
    const body: unknown = await res.clone().json();
    if (typeof body !== "object" || body === null) return { code: null, message: null };
    const { error, message } = body as { error?: unknown; message?: unknown };
    return { code: typeof error === "string" ? error : null,
      message: typeof message === "string" && message ? message : null };
  } catch {
    return { code: null, message: null };
  }
}

/**
 * Is this the server saying the feature is switched off (`HEALTH_INGEST_ENABLED` unset: a 503 with
 * `{ error: "unavailable" }`)? Any other 503 — `rate_limit_unavailable`, a proxy page, an empty
 * body — is a transient failure, so a caller must never remember it as "off".
 */
export async function isHealthFeatureOff(res: Response): Promise<boolean> {
  if (res.status !== 503) return false;
  return (await readErrorBody(res)).code === "unavailable";
}
