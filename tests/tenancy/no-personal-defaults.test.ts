import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

type RuleId = keyof typeof RULES;
type AllowEntry = { followUpId: string; ruleId: RuleId; path: string; line: number; lineSha256: string; reason: string };
const RULES = {
  PERSON_NAME: /\b(?:\x53\x61\x73\x68\x61|\x44\x65\x76\x69\x6e)\b/i,
  THIRD_PERSON: /\b(?:\x73\x68\x65|\x68\x65\x72|\x68\x65\x72\x73|\x68\x65\x72\x73\x65\x6c\x66)\b/i,
  PERSONAL_KEY: /\bSASHA_(?:SYNC_TOKEN|USER_ID|MCP_TOKEN)\b/, PERSONAL_SYMBOL:
    /\b(?:SEED_FOODS|seedFoods|PRESET_FOODS|REMOVED_SEED|RAMP_TABLE|rampTargets|RampControl|DEFAULT_TRAINING_WEEKDAYS)\b/,
  PERSONAL_TZ: /America\/New_York|her[_ -]zone/i, CONTEXT_KEY: /\bher_(?:clock|lists|recipes)\b/i,
  SINGLETON: /\.eq\(\s*["']id["']\s*,\s*["']\x73\x61\x73\x68\x61["']\s*\)/i, } as const;
const RITUAL = /coffee|pouches-pre|post-refuel|hot.chocolate|pre.training carbs/i;
const ROOT = process.cwd();
const ACTIVE_DOCS = ["AGENTS.md", "docs/code-map.md", "docs/phase-status.md", "docs/architecture.md", "docs/features.md"];
const lineHash = (line: string) => createHash("sha256").update(line).digest("hex");

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return [".ts", ".tsx"].includes(extname(p)) && !/(?:^|\/)tests?(?:\/|$)|\.(?:test|spec)\.[^.]+$/.test(p) ? [p] : [];
  });
}

describe("tenant-neutral active source", () => {
  it("keeps original-client ritual slots out of account-facing plan surfaces", () => {
    const paths = ["app/page.tsx", "components/settings/ScheduleSection.tsx", "components/CoachComposedCard.tsx",
      "components/coach/editors/BarcodeDraftEditor.tsx", "components/coach/editors/CaptureDraftEditor.tsx",
      "lib/ics.ts", "lib/coach/prompt.ts", "lib/server/day-context.ts"];
    expect(paths.filter((p) => RITUAL.test(readFileSync(join(ROOT, p), "utf8")))).toEqual([]);
  });
  it("names ritual slots outside the legacy modules only where saved data must stay readable", () => {
    const LEGACY = new Set(["lib/meals.ts", "lib/rotation.ts", "lib/plan-legacy.ts"]);
    const [SAVED, LABEL, FOOD] = [
      "accepts saved historical slot ids", "labels a saved historical slot", "names a food or drink, not a slot"];
    const DONE = "keeps an optional saved slot from blocking a done day";
    const READABLE: Record<string, string> = {
      "components/coach/blocks/log_draft.tsx": SAVED, "components/LoggedExtras.tsx": LABEL,
      "components/SlotCard.tsx": "documents the compact variant a saved ritual slot renders as",
      "components/week/WeekGrid.tsx": DONE, "lib/catalog/category-map.ts": FOOD, "lib/units.ts": FOOD, "lib/shopping/kroger/words.ts": FOOD,
      "lib/foods/aisle.ts": FOOD, "lib/shopping/kroger/holds.ts": FOOD, "lib/shopping/kroger/pick.ts": FOOD, "lib/shopping/average/foods.ts": FOOD,
      "lib/profile/local-avoid-command.ts": FOOD, "lib/coach/profile-synonyms.generated.ts": FOOD, "lib/coach/everyday-asks.ts": FOOD, "lib/coach/fact-rules.ts": FOOD,
      "lib/policy/diet-evidence.ts": FOOD, "lib/coach/medicine-emergency.ts": FOOD,
      "lib/log/contract.ts": SAVED, "lib/log/reconcile.ts": SAVED, "lib/coach/apply-shared.ts": LABEL,
      "lib/coach/apply-entries.ts": SAVED, "lib/coach/actions/copy.ts": LABEL, "lib/coach/attachments.ts": SAVED,
      "lib/coach/intent.ts": "reads a request that names a saved historical slot",
      "lib/coach/intent-questions.ts": "describes a saved historical slot to the intent pass",
      "lib/coach/types.ts": SAVED, "lib/sync/plan-days-schema.ts": SAVED, "lib/today/calendar.ts": DONE,
      "lib/capture/types.ts": SAVED, "lib/resolve.ts": "shows a ritual slot only when saved data exists for it", "lib/types.ts": SAVED,
    };
    const found = ["app", "components", "lib"].flatMap((d) => sourceFiles(join(ROOT, d)))
      .map((p) => relative(ROOT, p)).filter((p) => !LEGACY.has(p) && RITUAL.test(readFileSync(join(ROOT, p), "utf8")));
    expect(found.filter((p) => !READABLE[p])).toEqual([]);
    expect(Object.keys(READABLE).filter((p) => !found.includes(p))).toEqual([]);
  });
  it("contains no personal defaults or singleton identifiers", () => {
    const paths = ["app", "components", "lib"].flatMap((d) => sourceFiles(join(ROOT, d)))
      .concat(["middleware.ts", ".env.example", ...ACTIVE_DOCS].map((p) => join(ROOT, p))).filter(existsSync);
    const allow = JSON.parse(readFileSync(join(ROOT, "tests/tenancy/personal-defaults.allowlist.json"), "utf8")) as AllowEntry[];
    const [matched, failures] = [new Set<number>(), [] as string[]];
    allow.forEach((e, i) => {
      if (!e.followUpId || !e.reason || !RULES[e.ruleId]) failures.push(`invalid allowlist entry ${i + 1}`);
    });
    for (const abs of paths) {
      const rel = relative(ROOT, abs);
      readFileSync(abs, "utf8").split(/\r?\n/).forEach((line, idx) => {
        for (const [ruleId, rule] of Object.entries(RULES) as [RuleId, RegExp][]) {
          if (!rule.test(line)) continue;
          const [num, hash] = [idx + 1, lineHash(line)];
          const hit = allow.findIndex((e) => e.ruleId === ruleId && e.path === rel && e.line === num && e.lineSha256 === hash);
          if (hit >= 0) matched.add(hit);
          else failures.push(`${ruleId} ${rel}:${num} ${line.trim()}`);
        }
      });
    }
    allow.forEach((e, i) => { if (!matched.has(i)) failures.push(`stale allowlist entry ${i + 1}: ${e.path}:${e.line}`); });
    if (existsSync(join(ROOT, "docs/catalog/her-foods-mapping.csv"))) failures.push("obsolete docs/catalog mapping CSV still exists");
    expect(failures, failures.join("\n")).toEqual([]);
  });
});
