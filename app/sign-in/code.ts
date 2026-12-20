// Typed OTP fallback validation; Supabase mailer_otp_length is 8 (older codes were 6).
export const CODE_MIN_DIGITS = 6;
export const CODE_MAX_DIGITS = 8;
export const CODE_PATTERN = `[0-9]{${CODE_MIN_DIGITS},${CODE_MAX_DIGITS}}`;
export const normalizeCode = (raw: string): string => raw.replace(/\s+/g, "");
export const isValidCode = (code: string): boolean => new RegExp(`^${CODE_PATTERN}$`).test(code);
export const toCodeInput = (raw: string): string => normalizeCode(raw).slice(0, CODE_MAX_DIGITS);
