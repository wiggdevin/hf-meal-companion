import { checkAttemptLimit, recordFailedAttempt, SIGN_IN_LIMITED, SIGN_IN_OFFLINE } from "@/app/sign-in/attempt-limit";
import { LIMITED_CODES, UNAVAILABLE_CODES, type SignInError } from "@/lib/sign-in-client";

export type OtpAuth = {
  verifyOtp(params: { email: string; token: string; type: "email" }): Promise<{ error: SignInError | null }>;
};

export async function verifyOtpCode(auth: OtpAuth, email: string, code: string): Promise<string | null> {
  const address = email.trim();
  const limitKey = `otp:${address.toLowerCase()}`;
  const throttled = checkAttemptLimit(limitKey);
  if (throttled) return throttled;
  const { error } = await auth.verifyOtp({ email: address, token: code, type: "email" });
  if (!error) return null;
  if (LIMITED_CODES.has(error.code)) return SIGN_IN_LIMITED;
  if (UNAVAILABLE_CODES.has(error.code)) return SIGN_IN_OFFLINE;
  recordFailedAttempt(limitKey);
  return "That code did not work. Check it and try again.";
}
