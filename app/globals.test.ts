import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
const css = readFileSync(path.join(__dirname, "globals.css"), "utf-8");
const colors = [
  "paper", "charcoal", "fog", "graphite", "hairline", "signal",
  "plum", "sky", "green", "muted", "tangerine", "amber", "alert",
];
const entries = [
  "--radius-card:", "--radius-pill:", "--text-body:", "--text-display:",
  ".shell", ".surface", ".pill", ".pill-in", ".well", ".olive-panel",
  ".meal-card", ".meal-card-in", ".tab-glass", ".ts", ".btn-ink",
];
describe("globals.css", () => {
  it.each(colors)("keeps --color-%s", (name) => expect(css).toMatch(new RegExp(`--color-${name}:`)));
  it.each(entries)("keeps %s", (entry) => expect(css).toContain(entry));
});
