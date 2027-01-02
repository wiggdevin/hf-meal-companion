/** What the phone must not load. Every file that it does load takes room under the limit for all pages (scripts/bundle-budget.ts). */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildActionSchemas } from "@/lib/coach/actions/schemas-in-browser";
import { COMPANION_UI_ENABLED } from "@/lib/today/companion-ui";

// The build that people get. In development the galleries still show the companion.
vi.stubEnv("NODE_ENV", "production");
const { turbopack } = (await import("@/next.config")).default;
vi.unstubAllEnvs();

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
const FROM = /^\s*(?:import|export)\s+(?!type\b)([^;"']*?)\bfrom\s*["']([^"']+)["']|^\s*import\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/gm;
const onlyTypes = (names: string) => /^\{[^}]*\}\s*$/.test(names) && names.replace(/[{}\s]/g, " ").split(",").every((name) => !name.trim() || /^\s*type\s/.test(name));
const swapFor = (spec: string) => {
  const alias = turbopack?.resolveAlias?.[spec];
  return typeof alias === "object" && "browser" in alias ? String(alias.browser) : null;
};
function imports(file: string, inBrowser: boolean): string[] {
  return [...read(file).matchAll(FROM)].flatMap(([, names, from, alone, later]) => {
    const asked = (from && onlyTypes(names!) ? undefined : from) ?? alone ?? later ?? "", swap = inBrowser ? swapFor(asked) : null;
    const base = swap ? path.normalize(swap) : asked.startsWith("@/") ? asked.slice(2) : asked.startsWith(".") ? path.join(path.dirname(file), asked) : null;
    return base === null ? [] : ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => base + end).filter((f) => /\.tsx?$/.test(f) && existsSync(f)).slice(0, 1);
  });
}
const isClient = (file: string) => /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/.*\n\s*)*["']use client["']/.test(read(file));
function walk(from: string[], inBrowser: boolean): string[] {
  const seen = new Set<string>();
  for (let next = from; next.length;) {
    const fresh = [...new Set(next)].filter((f) => !seen.has(f));
    for (const f of fresh) seen.add(f);
    next = fresh.flatMap((f) => (!inBrowser && isClient(f) ? [] : imports(f, inBrowser)));
  }
  return [...seen];
}

describe("the files that the phone loads", () => {
  // From the pages and layouts to the first client files, and from there on with the swaps of the browser build. The galleries are for development.
  const entries = readdirSync("app", { recursive: true, encoding: "utf8" }).map((f) => `app/${f}`)
    .filter((f) => /(^|\/)(page|layout|template|error|not-found|global-error)\.tsx$/.test(f) && !/^app\/(design|api)\//.test(f));
  const loads = new Set(walk(walk(entries, false).filter(isClient), true));

  it("walks far enough to be worth trusting", () => {
    expect(loads.size).toBeGreaterThan(1000);
    for (const file of ["components/today/overview/CompanionSlot.tsx", "components/CoachActionCard.tsx", "lib/coach/apply-online.ts", "components/LogFoodSheet.tsx",
      "components/MealSwapSheet.tsx", "components/Onboarding/ConversationalOnboarding.tsx", "app/settings/agent/page.tsx"]) expect(loads, file).toContain(file);
  });

  it.skipIf(COMPANION_UI_ENABLED)("has none of the companion's parts while its switch is off", () => {
    expect([...loads].filter((f) => /^components\/today\/(care|scene)\/|CompanionCard|CompanionSection|SproutGuide/.test(f))).toEqual([]);
  });

  it("asks the switch before it shows a part that is swapped out", () => {
    const guards: Record<string, string> = {
      "app/settings/agent/page.tsx": "{COMPANION_UI_ENABLED && <CompanionSection />}",
      "components/Onboarding/ConversationalOnboarding.tsx": "{COMPANION_UI_ENABLED && <motion.div",
      "components/Onboarding/SavingStage.tsx": "{COMPANION_UI_ENABLED && <SproutGuide ",
      "components/today/overview/CompanionSlot.tsx": "const shown = useCompanionShown(mascot) && COMPANION_UI_ENABLED;",
    };
    expect([...loads].filter((f) => /<(CompanionCard|CompanionSection|SproutGuide)\b/.test(read(f))).sort()).toEqual(Object.keys(guards));
    for (const [file, guard] of Object.entries(guards)) expect(read(file), file).toContain(guard);
  });

  it("has the cards of the coach's actions, and not the check of what the model wrote", () => {
    expect(loads).toContain("lib/coach/actions/index.ts");
    expect(["lib/coach/actions/schemas.ts", "lib/coach/prompt.ts", "lib/ai/json-schema.ts"].filter((f) => loads.has(f))).toEqual([]);
    // The registry hands the schemas on by name. The one file of the phone that uses them does it in toMessageView, which only the server calls.
    const takes = (name: RegExp) => [...loads].filter((f) => name.test(read(f))).sort();
    expect(takes(/import \{[^}]*(Schema\b|SchemaFor\b)[^}]*\} from "@\/lib\/coach\/actions"/)).toEqual(["lib/coach/message-view.ts"]);
    expect(takes(/\btoMessageView\b/)).toEqual(["lib/coach/message-view.ts"]);
    const { strict, wireFor } = buildActionSchemas();
    for (const schema of [strict, wireFor()]) expect(() => schema.safeParse()).toThrow("not in the browser build (lib/coach/actions/schemas-in-browser.ts)");
  });
});
