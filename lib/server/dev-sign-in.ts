export const devSignInAllowed = (env: Record<string, string | undefined> = process.env): boolean =>
  env.NODE_ENV === "development" && !env.VERCEL && !env.VERCEL_ENV
  && typeof env.DEV_SIGN_IN_EMAIL === "string" && env.DEV_SIGN_IN_EMAIL.includes("@");
