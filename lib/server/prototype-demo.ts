import { HttpError } from "@/lib/server/auth";
import { devSignInAllowed } from "@/lib/server/dev-sign-in";

export function craftDemoAllowed() {
  return process.env.NODE_ENV === "development" && !process.env.VERCEL && !process.env.VERCEL_ENV &&
    process.env.NEXT_PUBLIC_CRAFT_DEMO === "1" &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === "http://127.0.0.1:57321" &&
    process.env.SUPABASE_URL === "http://127.0.0.1:57321";
}

export function requireDemo() {
  if (!craftDemoAllowed()) throw new HttpError(404, "not_found", "Not found.");
}

export function demoEmail(actor: string | null) {
  if (!devSignInAllowed()) return null;
  const email = process.env.DEV_SIGN_IN_EMAIL;
  if (actor === null) return email;
  if (!craftDemoAllowed() || email !== "craft-lift@example.test") return null;
  if (actor === "viewer") return "craft-viewer@example.test";
  if (actor === "outsider") return "craft-outsider@example.test";
  if (actor === "history") return "craft-history@example.test";
  return null;
}
