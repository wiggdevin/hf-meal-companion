/** /design galleries open signed-out only in dev with NEXT_PUBLIC_DESIGN_GALLERY_OPEN=1. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import middleware from "@/middleware";
import { designGalleryOpen } from "@/app/design/gallery-access";

afterEach(() => vi.unstubAllEnvs());

function signedOut(path: string) {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:9");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-key");
  return middleware(new NextRequest(`https://example.test${path}`));
}

describe("design gallery access", () => {
  it("is closed by default, even in development", async () => {
    expect(designGalleryOpen("/design/meal-cards")).toBe(false);
    expect((await signedOut("/design/meal-cards")).headers.get("location")).toContain("/sign-in");
  });

  it("is closed in a production build, opt-in or not", async () => {
    vi.stubEnv("NEXT_PUBLIC_DESIGN_GALLERY_OPEN", "1");
    vi.stubEnv("NODE_ENV", "production");
    expect(designGalleryOpen("/design/meal-cards")).toBe(false);
    expect((await signedOut("/design/meal-cards")).headers.get("location")).toContain("/sign-in");
  });

  it("opens the galleries, and only them, with the development opt-in", async () => {
    vi.stubEnv("NEXT_PUBLIC_DESIGN_GALLERY_OPEN", "1");
    expect((await signedOut("/design/meal-cards")).headers.get("location")).toBeNull();
    expect((await signedOut("/")).headers.get("location")).toContain("/sign-in");
    expect(designGalleryOpen("/designer")).toBe(false);
  });
});
