/** docs/readiness/flags.md names every rollout switch the app reads (W081). Names only, never values. */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const sources = ["app", "lib", "components"].flatMap((root) => readdirSync(join(process.cwd(), root), { recursive: true, encoding: "utf8" })
  .filter((f) => /\.tsx?$/.test(f) && !f.includes(".test.")).map((f) => read(join(root, f))));
const names = (pattern: RegExp) => [...new Set(sources.flatMap((s) => [...s.matchAll(pattern)].map((m) => m[1])))].sort();
const SWITCH = /\b(?:process\.env|env)\??\.([A-Z][A-Z0-9_]*(?:_ENABLED|_USER_IDS|_UI)|FEATURE_SCAN|CAPTURE_METHODS|JADOS_SOCIAL_FREE_TEXT|SUGGEST_VETO_LIVE|CATALOG_SEARCH_RERANK|NEXT_PUBLIC_(?:CATALOG_SEARCH|CHAT_ONBOARDING))\b/g;

describe("the rollout switch record", () => {
  it("has a row for every switch the code reads", () => {
    const record = read("docs/readiness/flags.md"), switches = names(SWITCH);
    expect(switches.length).toBeGreaterThan(20);
    expect(switches.filter((name) => !record.includes(`| \`${name}\` |`))).toEqual([]);
  });
  it("has every settable name the code reads in .env.example", () => {
    const platform = /^(NODE_ENV|PORT|VERCEL|VERCEL_.*|NEXT_PUBLIC_(BUILD_SHA|DEV_FRESHNESS))$/;
    const listed = new Set([...read(".env.example").matchAll(/^(?:# )?([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]));
    expect(names(/\bprocess\.env\.([A-Z][A-Z0-9_]+)/g).filter((n) => !platform.test(n) && !listed.has(n))).toEqual([]);
  });
});
