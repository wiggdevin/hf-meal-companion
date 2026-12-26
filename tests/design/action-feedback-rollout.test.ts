/** FluidVoice F01-F09: shared ActionFeedback contract on every named write surface. */
import { describe, expect, it } from "vitest";
import { readText } from "./_helpers";

const code = (path: string) => readText(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const OWNERS = [
  "app/page.tsx", "components/LogFoodSheet.tsx", "components/NoteSheet.tsx", "components/FoodSheet.tsx",
  "components/CaptureConfirm.tsx", "components/ScanConfirmSheet.tsx", "components/MyFoods.tsx",
  "components/settings/TargetsSection.tsx", "app/settings/agent/page.tsx", "components/Onboarding/OnboardingFlow.tsx",
];
const RENDERERS = ["components/SlotCard.tsx", "components/LoggedExtras.tsx"];
const PRESSABLE_FILES = [...OWNERS, ...RENDERERS, "components/Onboarding/FoodsStep.tsx", "components/settings/PickButton.tsx"];

/** Opening JSX tags of native buttons, read to their closing `>` across nested braces. */
function buttonTags(text: string): string[] {
  const tags: string[] = [];
  for (let opener = /<(?:motion\.)?button\b/g, m = opener.exec(text); m; m = opener.exec(text)) {
    let depth = 0, quote: string | null = null, end = m.index;
    for (let i = m.index + m[0].length; i < text.length; i += 1) {
      const ch = text[i];
      if (quote) { if (ch === quote && text[i - 1] !== "\\") quote = null; continue; }
      if (ch === '"' || ch === "'" || ch === "`") quote = ch;
      else if (ch === "{") depth += 1;
      else if (ch === "}") depth -= 1;
      else if (ch === ">" && depth === 0) { end = i; break; }
    }
    tags.push(text.slice(m.index, end + 1));
  }
  return tags;
}

describe("the action-feedback rollout", () => {
  it.each(OWNERS)("%s runs its write through the shared ActionFeedback", (path) => {
    const text = readText(path);
    expect(text).toMatch(/useActionFeedback\(\)|useSettingsWrite\(/);
    expect(text).toMatch(/<ActionFeedbackToast\b/);
  });
  it.each(RENDERERS)("%s draws its owner's state through the shared feedback props", (path) => {
    expect(readText(path)).toMatch(/feedbackStateProps\(/);
  });
  it("keys Today's eaten and meal runs to the slot that started them", () => {
    const page = readText("app/page.tsx");
    expect(page.match(/useActionFeedback\(\)/g)).toHaveLength(1);
    for (const re of [/todayFeedback\.run\([\s\S]{0,500}?key: `eaten:\$\{slotId\}`/,
      /eatenFeedback=\{todayFeedback\.phaseFor\(`eaten:\$\{slot\.slot\}`\)\}/,
      /mealFeedback=\{todayFeedback\.phaseFor\(`meal:\$\{slot\.slot\}`\)\}/,
      /retryState=\{todayFeedback\.phaseFor\(`retry:\$\{item\.entry\.id\}`\)\}/]) expect(page).toMatch(re);
    for (const run of page.match(/todayFeedback\.run\([\s\S]*?\{ kind: "(?:commit|change)"[^}]*/g) ?? []) {
      expect(run).toMatch(/queue: true/);
    }
    expect(page).not.toMatch(/mealActionError/);
    expect(page).not.toMatch(/<Toast\b/);
  });
  it.each(PRESSABLE_FILES)("every button in %s uses the shared tap treatment", (path) => {
    const text = code(path);
    const tapped = (name: string) => new RegExp(`const ${name} =\\s*"[^"]*\\btap\\b`).test(text);
    const missing = buttonTags(text).filter((tag) => !/\btap\b/.test(tag)
      && ![...tag.matchAll(/\{?\$?\{([A-Z_]+)\}/g)].some((m) => tapped(m[1])));
    expect(missing).toEqual([]);
  });
  it.each(PRESSABLE_FILES)("every persistently selected control in %s says so", (path) => {
    const selectable = buttonTags(code(path)).filter((tag) => /chip-on|--color-selected|btn-primary" : "well/.test(tag));
    for (const tag of selectable) expect(tag).toMatch(/aria-(pressed|selected|checked)=|\bchecked=/);
  });
});

describe("blockers", () => {
  it("shows a log sheet's blocker as a red Notice, never a quiet olive status", () => {
    const blockers = code("components/LogFoodSheet.tsx").match(/<Notice tone="error" title=\{blocked\}/g) ?? [];
    expect(blockers).toHaveLength(2);
    for (const tag of blockers) expect(tag).not.toMatch(/olive-panel/);
  });
});

describe("the outcome roles", () => {
  it("keeps pending amber, failure red, change ink and success sage (High Frequency 2026-11-18)", () => {
    const globals = readText("app/globals.css"), css = readText("components/ui/ActionFeedback.module.css");
    for (const re of [/--color-feedback-pending: var\(--color-warning\)/, /--color-feedback-failure: var\(--color-alert\)/,
      /--color-feedback-change: #141a19/, /--color-feedback-success: var\(--color-sage\)/]) expect(globals).toMatch(re);
    for (const re of [/\[data-feedback-state="pending"\][^}]*--color-feedback-pending/,
      /\[data-feedback-state="changed"\][^}]*--color-feedback-change/, /\.error \{[^}]*--color-feedback-failure/]) expect(css).toMatch(re);
  });
  it("keeps a change marked for four seconds", () => {
    expect(readText("components/ui/ActionFeedback.tsx")).toMatch(/const CHANGE_MS = 4_000;/);
  });
});
