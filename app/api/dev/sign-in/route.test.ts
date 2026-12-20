import { describe, expect, it } from "vitest";
import { devSignInAllowed } from "@/lib/server/dev-sign-in";
const dev = { NODE_ENV: "development", DEV_SIGN_IN_EMAIL: "someone@example.com" };
describe("devSignInAllowed", () => {
  it.each([
    ["local dev with email", dev, true],
    ["production", { ...dev, NODE_ENV: "production" }, false],
    ["VERCEL=1", { ...dev, VERCEL: "1" }, false],
    ["VERCEL_ENV=preview", { ...dev, VERCEL_ENV: "preview" }, false],
    ["missing email", { NODE_ENV: "development" }, false],
    ["empty email", { NODE_ENV: "development", DEV_SIGN_IN_EMAIL: "" }, false],
  ])("%s -> %s", (_label, env, expected) => expect(devSignInAllowed(env)).toBe(expected));
});
