import { execSync } from "node:child_process";
import type { NextConfig } from "next";
import { readFreshness } from "./lib/dev/freshness";
import { securityHeaderRules } from "./lib/security-headers";
import { COMPANION_UI_ENABLED } from "./lib/today/companion-ui";

// Dev only: how far this checkout is behind main, for the old-code banner (lib/dev/freshness.ts).
const devFreshness = process.env.NODE_ENV === "production" ? null
  : readFreshness((args) => execSync(`git ${args}`, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));

const companionOff = { browser: "./lib/today/companion-off.ts" };

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_DEV_FRESHNESS: JSON.stringify(devFreshness),
    // The commit a crash report came from (lib/client-error-reporter.ts): a stale installed PWA
    // can run an older build than the server's.
    NEXT_PUBLIC_BUILD_SHA: process.env.VERCEL_GIT_COMMIT_SHA ?? "",
  },
  // Without this, `next dev` writes its own upgrade instructions into AGENTS.md and leaves the checkout changed.
  experimental: {
    agentUpgrade: false,
    // Separate shared modules early so screens can reuse one copy across navigations.
    // Measure both first-load and total compressed size on each production build.
    turbopackChunking: { requestCost: 0, minChunkSize: 10000, maxMergeChunkSize: 35000, maxChunkSize: 800000, maxChunkCountPerGroup: 30 },
  },
  // Keep the development toolbar away from the phone dock and the header avatar (top-right).
  devIndicators: { position: "top-left" },
  turbopack: {
    rules: {
      "**/lib/coach/actions/*.ts": { condition: "browser", loaders: ["./scripts/build/action-cards.cjs"], as: "*.ts" },
      // The phone gets the bundled food table by column, which is a quarter smaller. The server reads the JSON itself.
      "**/lib/food-db.json": { condition: "browser", loaders: ["./scripts/build/pack-food-db.cjs"], as: "*.js" },
    },
    resolveAlias: {
      // Parts of supabase-js that only the server uses. The browser gets a small stand-in, in development too.
      "@supabase/functions-js": { browser: "./lib/supabase/not-in-browser.ts" },
      "@supabase/realtime-js": { browser: "./lib/supabase/not-in-browser.ts" },
      "@supabase/storage-js": { browser: "./lib/supabase/not-in-browser.ts" },
      // The same for the prompt writer in json-render, and for the parts of leaflet that the store map does not draw.
      "@json-render/core": { browser: "./lib/genui/core-in-browser.ts" },
      leaflet: { browser: "./lib/maps/leaflet-in-browser.ts" },
      // The same for what every zod schema and every sign-in client carry along, and only the server uses or nobody does.
      // These are files inside the two packages, so the key is the path as the package itself writes it.
      "../core/json-schema-processors.js": { browser: "./lib/json-schema-in-browser.ts" },
      "../core/to-json-schema.js": { browser: "./lib/json-schema-in-browser.ts" },
      "./lib/webauthn": { browser: "./lib/supabase/not-in-browser.ts" },
      "./lib/web3/ethereum": { browser: "./lib/supabase/not-in-browser.ts" },
      // The phone shows the cards of the coach's actions. Only the server checks what the model wrote.
      "@/lib/coach/actions/schemas": { browser: "./lib/coach/actions/schemas-in-browser.ts" },
      // These development-only pages return notFound() before render. Keep their fixture
      // data and old animation galleries out of the client chunks in a production build.
      ...(process.env.NODE_ENV === "production" ? { "@/app/design/*Gallery": "./app/design/unavailable.ts",
        "@/components/Onboarding/OnboardingGallery": "./app/design/unavailable.ts" } : {}),
      // Nobody sees the companion while it is switched off, except in those galleries. The switch brings its parts back.
      ...(process.env.NODE_ENV === "production" && !COMPANION_UI_ENABLED ? { "@/components/today/overview/CompanionCard": companionOff,
        "@/components/settings/CompanionSection": companionOff, "@/components/Onboarding/SproutGuide": companionOff } : {}),
    },
  },
  // Snapshot v3 (Phase 18 W8) reads the W1b artifacts and the NCHS ruling from disk at run time
  // (lib/foods/universe/artifacts.ts): without them in the bundle the prior reads as neutral.
  outputFileTracingIncludes: {
    "/api/foods/eligible": ["./lib/foods/universe/artifacts/**", "./docs/decisions/2026-10-05-nhanes-aggregate-use.md"],
    // 2a R6: the swap route orders candidates by the substitute graph, read from disk the same way.
    "/api/recipes/[id]/swaps": ["./lib/foods/universe/artifacts/substitute-graph.json"],
  },
  // /scan lives inside the coach now. A config redirect runs before the auth middleware, so a
  // deep link or QR code lands in the chat after sign-in instead of on a retired page.
  // Security response headers on every route, /api/*, the manifest and sw.js included
  // (lib/security-headers.ts; audit 2026-10-08 §5).
  async headers() {
    return securityHeaderRules();
  },
  async redirects() {
    return [{ source: "/scan", destination: "/coach?open=scan", permanent: false }];
  },
};

export default nextConfig;
