// Shared ?error= codes between app/auth/callback/route.ts and app/sign-in/page.tsx.
export const CALLBACK_ERRORS = {
  missing_code: "That link didn't work. Try again, or use the code from the email.",
  exchange_failed: "That link didn't work. Try again, or use the code from the email.",
  rate_limited: "Too many tries. Wait a minute, then try again.",
  service_unavailable: "Could not reach the sign-in service. Check your connection and try again.",
  oauth_unavailable: "Google sign-in is not available right now. Use email or password instead.",
  oauth_denied: "Google sign-in was cancelled.",
} as const;

export type CallbackError = keyof typeof CALLBACK_ERRORS;
export function callbackErrorText(code: string | null): string {
  return code !== null && Object.hasOwn(CALLBACK_ERRORS, code) ? CALLBACK_ERRORS[code as CallbackError] : "";
}
