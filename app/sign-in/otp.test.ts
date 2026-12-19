import { beforeEach, describe, expect, it } from "vitest";
import { checkAttemptLimit, recordFailedAttempt, resetAttemptLimits } from "./attempt-limit";
import { CODE_MAX_DIGITS, CODE_MIN_DIGITS, CODE_PATTERN, isValidCode, normalizeCode, toCodeInput } from "./code";
import { verifyOtpCode, type OtpAuth } from "./otp";
const KEY = "otp:person@example.com", WAIT = "Too many tries. Wait a few minutes, then try again.";
const DOWN = "Could not reach the sign-in service. Check your connection and try again.";
const auth = (error: { code: string } | null): OtpAuth & { calls: unknown[] } => {
  const calls: unknown[] = []; return { calls, async verifyOtp(p) { calls.push(p); return { error }; } };
};
describe("checkAttemptLimit", () => {
  beforeEach(resetAttemptLimits);
  it("allows 4 failures, locks at 5, never counts checks, and isolates keys", () => {
    for (let i = 0; i < 20; i += 1) expect(checkAttemptLimit(KEY)).toBeNull();
    for (let i = 0; i < 4; i += 1) recordFailedAttempt(KEY);
    expect(checkAttemptLimit(KEY)).toBeNull(); recordFailedAttempt(KEY);
    expect(checkAttemptLimit(KEY)).toMatch(/too many attempts/i); recordFailedAttempt(KEY);
    expect([checkAttemptLimit("otp:other@example.com"), checkAttemptLimit("password:person@example.com")]).toEqual([null, null]);
  });
});
describe("code helpers", () => {
  it.each([["123 456", "123456"], [" 123456 ", "123456"], ["1 2 3 4 5 6", "123456"], ["123456", "123456"]])(
    "normalizeCode(%j) -> %j", (raw, exp) => expect(normalizeCode(raw)).toBe(exp));
  it.each([["123456", true], ["000000", true], ["1234567", true], ["12345678", true],
    ["12345", false], ["123456789", false], ["12345a", false], ["", false], ["123 456", false]])(
    "isValidCode(%j) -> %s", (val, exp) => expect(isValidCode(val)).toBe(exp));
  it("supports 6-8 digits and clamps pasted input to digits only", () => {
    expect([CODE_MAX_DIGITS, CODE_PATTERN]).toEqual([8, `[0-9]{${CODE_MIN_DIGITS},${CODE_MAX_DIGITS}}`]);
    expect([CODE_MIN_DIGITS, CODE_MAX_DIGITS, CODE_MIN_DIGITS - 1, CODE_MAX_DIGITS + 1].map((n) => isValidCode("1".repeat(n))))
      .toEqual([true, true, false, false]);
    expect(["1234 5678", " 1234\n5678 ", "1234567890", "123456"].map(toCodeInput))
      .toEqual(["12345678", "12345678", "12345678", "123456"]);
    expect(isValidCode(toCodeInput("1234 5678"))).toBe(true);
    for (const raw of ["1234 5678", "12 34 56 78", "\t12345678\n"]) expect(toCodeInput(raw)).toMatch(/^[0-9]*$/);
  });
});
describe("verifyOtpCode", () => {
  beforeEach(resetAttemptLimits);
  it("trims email on success and rejects invalid codes plainly", async () => {
    const ok = auth(null); expect(await verifyOtpCode(ok, " test@example.com ", "123456")).toBeNull();
    expect(ok.calls).toEqual([{ email: "test@example.com", token: "123456", type: "email" }]);
    expect(await verifyOtpCode(auth({ code: "invalid_code" }), "test@example.com", "000000"))
      .toBe("That code did not work. Check it and try again.");
  });
  it("locks one email after 5 guesses without calling Supabase or blocking others", async () => {
    const a = auth({ code: "invalid_code" });
    for (let i = 0; i < 5; i += 1) await verifyOtpCode(a, "test@example.com", "000000");
    expect(await verifyOtpCode(a, "test@example.com", "000000")).toMatch(/too many attempts/i);
    expect(a.calls).toHaveLength(5); await verifyOtpCode(a, "someone-else@example.com", "111111"); expect(a.calls).toHaveLength(6);
  });
  it.each([["rate_limited", WAIT], ["auth_rate_limited", WAIT], ["rate_limit_unavailable", DOWN],
    ["auth_unavailable", DOWN], ["failed", DOWN], ["internal", DOWN], ["offline", DOWN]])(
    "maps %s", async (code, msg) => expect(await verifyOtpCode(auth({ code }), "test@example.com", "12345678")).toBe(msg));
});
