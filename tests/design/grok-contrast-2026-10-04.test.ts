import { describe, expect, it } from "vitest";
import { MEAL_TITLE } from "@/lib/design/meal-type";
import { blockAfter, readText } from "./_helpers";
import { contrast, GLOBALS_CSS, gradient, hexToRgb, luminance, MIN, over, type Rgb, SECTIONS, token, worst } from "./contrast-table";

/** Pins the 2026-10-04 Grok audit claims against real CSS: all four surfaces are ivory tints, not dark. */
const AFTER_DARK_CSS = readText("components/AfterDarkCards.module.css");
const LOGGED_EXTRAS = readText("components/LoggedExtras.tsx");
const COACH_ACTION_CARD = readText("components/CoachActionCard.tsx");
const NOTE_SHEET = readText("components/NoteSheet.tsx");
const ONBOARDING_STEPS = readText("components/Onboarding/OnboardingSteps.tsx");
const INSTALL_PROMPT = readText("components/InstallPrompt.tsx");
const PROPOSAL_CARD = readText("components/ProposalCard.tsx");

const hexesIn = (text: string) => {
  const found = Array.from(text.matchAll(/#[0-9a-f]{6}/gi), (m) => hexToRgb(m[0]));
  if (!found.length) throw new Error(`no hex colour in: ${text}`);
  return found;
};
const expectTextPasses = (bg: Rgb[], ...fgs: Rgb[]) => {
  for (const fg of fgs) expect(worst(fg, bg)).toBeGreaterThanOrEqual(MIN.text);
};
const [CHARCOAL, GRAPHITE, MUTED, ON_CHARCOAL] = ["charcoal", "graphite", "muted", "on-charcoal"].map((k) => token(k));
const GRAD_CARD = gradient("card"), GRAD_PANEL = gradient("panel");
const IVORY = [...GRAD_CARD, ...GRAD_PANEL, ...gradient("sheet"), token("surface")];

describe("Grok audit 2026-10-04: logged-card-in is ivory, not matte", () => {
  const loggedCardIn = hexesIn(blockAfter(GLOBALS_CSS, "Ivory with a hairline"));

  it("the CSS background is light (app/globals.css, .logged-card-in)", () => {
    for (const rgb of loggedCardIn) expect(luminance(rgb)).toBeGreaterThan(0.5);
  });
  it("LoggedExtras.tsx renders title, time, kcal, check-this and note in passing ink roles", () => {
    for (const re of [/\$\{MEAL_TITLE\.compact\}/, /shrink-0 text-tiny font-normal tabular-nums text-muted/,
      /text-tiny font-normal leading-body-sm tabular-nums text-muted/,
      /text-tiny font-normal text-muted">Best guess\. Check it\./, /italic text-muted/]) expect(LOGGED_EXTRAS).toMatch(re);
    expect(MEAL_TITLE.compact).toMatch(/\btext-charcoal\b/);
    expectTextPasses(loggedCardIn, CHARCOAL, MUTED);
  });
  it("LoggedExtras EntryText never uses a dark-surface-only role", () => {
    const entryText = LOGGED_EXTRAS.slice(LOGGED_EXTRAS.indexOf("function EntryText"), LOGGED_EXTRAS.indexOf("function EntryPills"));
    expect(entryText).not.toMatch(/text-on-(olive|primary|selected)/);
  });
  it("the after-dark snack ticket overrides the card to --grad-card, never --grad-matte", () => {
    const snackBlock = blockAfter(AFTER_DARK_CSS, ".snackTicket :global(.logged-card-in)");
    expect(snackBlock).toMatch(/background:\s*var\(--grad-card\)/);
    expect(snackBlock).not.toMatch(/--grad-matte|charcoal/);
    expectTextPasses(GRAD_CARD, CHARCOAL, MUTED);
  });
  it("LoggedExtraCard never applies the .matte scope", () => {
    expect(LOGGED_EXTRAS).not.toMatch(/\bmatte\b/);
  });
});

describe("Grok audit 2026-10-04: .olive-panel is a light tint, not dark olive", () => {
  const panelBlock = blockAfter(GLOBALS_CSS, "Never `text-on-olive` here");
  const panelAlpha = Number(/background:\s*rgb\(var\(--section-rgb\) \/ ([\d.]+)\)/.exec(panelBlock)![1]);

  it("sets ink text and a translucent section tint, never cream", () => {
    expect(panelBlock).toMatch(/color:\s*var\(--color-text-primary\)/);
    expect(panelBlock).not.toMatch(/on-olive/);
    expect(panelAlpha).toBeLessThanOrEqual(0.1);
  });
  it("every section hue composited at that alpha over ivory stays light enough for ink", () => {
    for (const hue of Object.values(SECTIONS)) {
      for (const base of IVORY) {
        const composite = over(hue, panelAlpha, base);
        expect(luminance(composite)).toBeGreaterThan(0.5);
        expect(contrast(CHARCOAL, composite)).toBeGreaterThanOrEqual(MIN.text);
        expect(contrast(MUTED, composite)).toBeGreaterThanOrEqual(MIN.text);
      }
    }
  });
  it("CoachActionCard pairs olive-panel with text-charcoal, inside ivory .meal-card-in", () => {
    expect(COACH_ACTION_CARD).toMatch(/olive-panel px-3 py-2 text-tiny font-normal tabular-nums text-charcoal/);
    expect(COACH_ACTION_CARD).not.toMatch(/\bmatte\b/);
    const mealBlock = blockAfter(GLOBALS_CSS, "\n.meal-card-in {");
    const mealAlpha = Number(/rgb\(var\(--section-rgb\) \/ ([\d.]+)\) 0%/.exec(mealBlock)![1]);
    const [mealBase] = hexesIn(mealBlock);
    for (const hue of Object.values(SECTIONS)) {
      const stacked = over(hue, panelAlpha, over(hue, mealAlpha, mealBase));
      expect(contrast(CHARCOAL, stacked)).toBeGreaterThanOrEqual(MIN.text);
      expect(contrast(MUTED, stacked)).toBeGreaterThanOrEqual(MIN.text);
    }
  });
  it("NoteSheet ON_OLIVE rows and kcal line both resolve to ink", () => {
    expect(NOTE_SHEET).toMatch(/const ON_OLIVE = "text-caption font-normal text-charcoal"/);
    expect(NOTE_SHEET).toMatch(/text-body font-medium text-on-charcoal tabular-nums/);
    expect(NOTE_SHEET).not.toMatch(/\bmatte\b/);
    expect(ON_CHARCOAL).toEqual(CHARCOAL);
    expectTextPasses(IVORY, ON_CHARCOAL);
  });
  it("OnboardingSteps MacroPanel sits on ivory .surface with text-muted title", () => {
    expect(ONBOARDING_STEPS).toMatch(/function MacroPanel[\s\S]{0,150}olive-panel flex flex-col gap-2 p-4/);
    expect(ONBOARDING_STEPS).toMatch(/text-tiny font-normal leading-body-sm text-muted">\{title\}/);
    expect(ONBOARDING_STEPS).not.toMatch(/\bmatte\b/);
    expectTextPasses(IVORY, MUTED);
  });
});

describe("Grok audit 2026-10-04: InstallPrompt and ProposalCard paint ivory, not charcoal", () => {
  it("--grad-panel is ivory and --grad-matte is dark", () => {
    for (const rgb of GRAD_PANEL) expect(luminance(rgb)).toBeGreaterThan(0.5);
    for (const rgb of gradient("matte")) expect(luminance(rgb)).toBeLessThan(0.15);
  });
  it("InstallPrompt uses .shell/.surface (--grad-card) and never --grad-matte or .matte", () => {
    for (const re of [/className="shell"/, /className="surface /, /text-charcoal/, /text-graphite/]) expect(INSTALL_PROMPT).toMatch(re);
    expect(INSTALL_PROMPT).not.toMatch(/--grad-matte|\bmatte\b/);
    expect(INSTALL_PROMPT).not.toMatch(/background:\s*"var\(--grad-matte\)"/);
    expectTextPasses(GRAD_CARD, CHARCOAL, GRAPHITE);
  });
  it("ProposalCard is an ivory CardFrame (--grad-card) with charcoal/graphite text", () => {
    for (const re of [/<CardFrame\b/, /text-caption font-normal text-charcoal/,
      /text-tiny font-normal leading-body-sm text-graphite/]) expect(PROPOSAL_CARD).toMatch(re);
    expect(PROPOSAL_CARD).not.toMatch(/tone="(ink|olive)"/);
    expect(PROPOSAL_CARD).not.toMatch(/--grad-matte|\bmatte\b/);
    expectTextPasses(GRAD_CARD, CHARCOAL, GRAPHITE);
    expectTextPasses(GRAD_PANEL, CHARCOAL);
  });
});

describe("Grok audit 2026-10-04: no dark-mode/after-dark scope remaps these tokens", () => {
  it("app/globals.css defines no prefers-color-scheme or [data-theme] remap", () => {
    expect(GLOBALS_CSS).not.toMatch(/prefers-color-scheme|\[data-theme/);
  });
  it("data-after-dark-snack carries no CSS rule of its own", () => {
    expect(GLOBALS_CSS).not.toMatch(/data-after-dark-snack/);
    expect(AFTER_DARK_CSS).not.toMatch(/data-after-dark-snack/);
  });
  it("none of the six audited components apply .matte", () => {
    for (const source of [LOGGED_EXTRAS, COACH_ACTION_CARD, NOTE_SHEET, ONBOARDING_STEPS, INSTALL_PROMPT, PROPOSAL_CARD]) {
      expect(source).not.toMatch(/\bmatte\b/);
    }
  });
});
