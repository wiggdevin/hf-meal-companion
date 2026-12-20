import { checkAttemptLimit, recordFailedAttempt, SIGN_IN_LIMITED, SIGN_IN_OFFLINE } from "@/app/sign-in/attempt-limit";
import { LIMITED_CODES, UNAVAILABLE_CODES, type SignInError } from "@/lib/sign-in-client";

export type PasswordAuth = {
  signInWithPassword(credentials: { email: string; password: string }): Promise<{ error: SignInError | null }>;
};

export async function signInWithPassword(auth: PasswordAuth, email: string, password: string): Promise<string | null> {
  const address = email.trim();
  if (!address || !password.trim()) return "Enter your email and password.";
  const limitKey = `password:${address.toLowerCase()}`;
  const throttled = checkAttemptLimit(limitKey);
  if (throttled) return throttled;
  try {
    const { error } = await auth.signInWithPassword({ email: address, password });
    if (!error) return null;
    if (LIMITED_CODES.has(error.code)) return SIGN_IN_LIMITED;
    if (UNAVAILABLE_CODES.has(error.code)) return SIGN_IN_OFFLINE;
    recordFailedAttempt(limitKey);
    return "That email and password did not match.";
  } catch {
    return SIGN_IN_OFFLINE;
  }
}
