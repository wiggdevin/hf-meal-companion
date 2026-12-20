import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import entries from "./admin-entry-points.json";
import allowlist from "./admin-pending.allowlist.json";
type Entry = { test?: string; via?: string };
const declared = entries as Record<string, Entry>;
const allowed = allowlist as { date: string; approver: string; openItem: string; entries: Record<string, string> };
const USES_ADMIN = new RegExp([
  String.raw`["'](?:@\/|(?:\.\.?\/)+)(?:lib\/)?server\/admin["']`, String.raw`\badminClient(?:ForCli)?\s*\(`,
  String.raw`SUPABASE_(?:TEST_)?SERVICE_ROLE_KEY`, String.raw`\badmin\??\s*:\s*(?:SupabaseClient|ReturnType<typeof adminClient>)`,
].join("|"));
const code = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const sourceFiles = (dir: string) => (readdirSync(dir, { recursive: true }) as string[])
  .map((f) => `${dir}/${f}`).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f));
const moduleOf = (file: string) => `@/${file.replace(/\.tsx?$/, "")}`;
const hasCanary = (file: string, v: Entry): boolean => {
  if (!v.test || !/^tests\/tenancy\/admin-[a-z-]+\.test\.ts$/.test(v.test) || !existsSync(v.test)) return false;
  if (file.startsWith("app/") && v.via !== undefined && v.via !== moduleOf(file)) return false;
  const src = readFileSync(v.test, "utf8");
  return /canary/i.test(src) && src.includes(`"${v.via ?? moduleOf(file)}"`);
};
const uncovered = Object.entries(declared).filter(([file, v]) => !hasCanary(file, v)).map(([f]) => f).sort();
const open = Object.keys(allowed.entries).sort();
describe("admin-client entry points (spec 3.5)", () => {
  it("the generated list equals the manifest", () => {
    const found = ["app", "lib"].flatMap(sourceFiles).filter((f) => f !== "lib/server/admin.ts" && USES_ADMIN.test(code(f))).sort();
    expect(found).toEqual(Object.keys(declared).sort());
  });
  it("every entry has a canary test or is an allowlisted open exception", () => {
    expect(uncovered.filter((f) => !(f in allowed.entries))).toEqual([]);
  });
  it("the allowlist names only entries that exist and still lack a canary test", () => {
    expect(open.filter((f) => !uncovered.includes(f))).toEqual([]);
  });
  it("the allowlist is dated, names its approver and its open item, and gives each reason", () => {
    expect(allowed.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(allowed.approver).toBe("Devin"); expect(allowed.openItem).toMatch(/PR #\d+/);
    expect(Object.entries(allowed.entries).filter(([, why]) => why.trim().length < 20).map(([f]) => f)).toEqual([]);
  });
  it(`OPEN: ${open.length} of ${Object.keys(declared).length} admin entry points have no canary test yet`, () => {
    console.info(`admin entry points without a canary test (${open.length}, allowlisted ${
      allowed.date}, ${allowed.openItem}):\n${open.map((f) => `  - ${f}`).join("\n")}`);
    expect(open.length).toBe(uncovered.length);
  });
});
