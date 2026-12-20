"use client";
import { fetchWithDeadline } from "@/lib/fetch-with-deadline";
export type SignInError = { code: string };
export type SignInResult = { error: SignInError | null };
export const LIMITED_CODES: ReadonlySet<string> = new Set(["rate_limited", "auth_rate_limited"]);
export const UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
  "offline", "failed", "rate_limit_unavailable", "auth_unavailable", "internal",
]);
async function post(path: string, body: unknown): Promise<SignInResult> {
  let res: Response;
  try {
    res = await fetchWithDeadline("signIn", path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body),
    });
  } catch {
    return { error: { code: "offline" } };
  }
  if (res.ok) return { error: null };
  const answer = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return { error: { code: typeof answer?.error === "string" ? answer.error : "failed" } };
}
export function googleSignInUrl(next: string): string {
  return new URL(`/api/auth/google?next=${encodeURIComponent(next)}`, window.location.origin).toString();
}
export function signInAuth() {
  return {
    signInWithOtp: (args: { email: string; create: boolean; next: string }): Promise<SignInResult> =>
      post("/api/auth/otp", args),
    verifyOtp: (args: { email: string; token: string; type: "email" }): Promise<SignInResult> =>
      post("/api/auth/verify", { email: args.email, code: args.token }),
    signInWithPassword: (args: { email: string; password: string }): Promise<SignInResult> =>
      post("/api/auth/password", args),
  };
}
