/** Pure error classifiers for capacity, caller cancellation, and project-level 403 denials. */
export function isCallerCancellation(e: unknown): boolean {
  return e instanceof Error && e.name === "AbortError" && !/did not answer within|timed? ?out/i.test(e.message);
}

export function isCapacityFailure(e: unknown): boolean {
  const status = (e as { status?: unknown } | null)?.status;
  if (status === 503 || status === 429) return true;
  if (!(e instanceof Error)) return false;
  return e.message.startsWith("circuit open")
    || /\b(503|429)\b|unavailable|overloaded|resource[_ ]exhausted|quota/i.test(e.message);
}
/** Only model-level capacity failures justify another model on the same key (not 429 quota or schema). */
export function worthAnotherModel(e: unknown): boolean {
  const status = (e as { status?: unknown } | null)?.status;
  if (status === 429 || isPermissionDeniedFailure(e)) return false;
  if (e instanceof Error && /schema|quota|resource[_ ]exhausted/i.test(e.message)) return false;
  return isCapacityFailure(e);
}
/** True for a provider HTTP 403 denying the project (opens circuit immediately, warrants another provider). */
export function isPermissionDeniedFailure(e: unknown): boolean {
  const status = (e as { status?: unknown } | null)?.status;
  return status === 403 && e instanceof Error && /permission[_ ]denied|denied access/i.test(e.message);
}
