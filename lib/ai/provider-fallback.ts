/** True when a failure justifies falling back to a different provider. */
import { CallRefused, classifyFailure, ProviderHttpError, SchemaRejection } from "@/lib/ai/call";
import { isCallerCancellation, isPermissionDeniedFailure } from "@/lib/ai/failures";
import { HttpError } from "@/lib/server/auth";

export function providerFallbackWorthTrying(error: unknown): boolean {
  if (isCallerCancellation(error) || error instanceof HttpError || error instanceof CallRefused || error instanceof SchemaRejection) {
    return false;
  }
  if (isPermissionDeniedFailure(error)) return true;
  if (error instanceof ProviderHttpError) return error.status === 429 || (error.status >= 500 && error.status < 600);
  if (classifyFailure(error) === "timeout") return true;
  if (error instanceof TypeError && error.message === "fetch failed") return true;
  return error instanceof Error && error.message.startsWith("circuit open");
}
