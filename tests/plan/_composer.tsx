import { render } from "@testing-library/react";
import { afterAll, beforeAll } from "vitest";
import PlanComposer from "@/components/plan/PlanComposer";

export const COMPOSER_WIDTH = 320;
export const COMPOSER_HEIGHT = 56;
export function installComposerFormBox() {
  const prevW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
  const prevH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, "offsetWidth",
      { configurable: true, get() { return this.tagName === "FORM" ? COMPOSER_WIDTH : 0; } });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight",
      { configurable: true, get() { return this.tagName === "FORM" ? COMPOSER_HEIGHT : 0; } });
  });
  afterAll(() => {
    if (prevW) Object.defineProperty(HTMLElement.prototype, "offsetWidth", prevW);
    if (prevH) Object.defineProperty(HTMLElement.prototype, "offsetHeight", prevH);
  });
}
export const baseComposer = (props: Partial<Parameters<typeof PlanComposer>[0]> = {}) => render(
  <PlanComposer draft="" onDraft={() => {}} onSubmit={() => {}} onPhoto={() => {}} busy={false} {...props} />,
);
