/** Injects hand-written app CSS (in `app/layout.tsx` order) into jsdom for cascade checks. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
const SHEETS = ["globals", "dash", "jados-kit", "jados", "jados-ios", "jados-surfaces", "jados-meals"];
export function installAppStyles(): () => void {
  const added = SHEETS.map((name) => {
    const style = document.createElement("style");
    style.textContent = readFileSync(join(process.cwd(), "app", `${name}.css`), "utf8").replace(/@import[^;]+;/g, "");
    document.head.append(style); return style;
  });
  return () => added.forEach((style) => style.remove());
}
export const px = (value: string): number => Number(value.match(/(-?\d+(?:\.\d+)?)px/)?.[1] ?? 0);
export const bottomClearance = (main: Element): number =>
  px(getComputedStyle(main).paddingBottom) + px(getComputedStyle(document.body).paddingBottom);
