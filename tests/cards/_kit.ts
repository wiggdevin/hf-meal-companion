/** Shared concise assertion and DOM helpers for `tests/cards/`. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { expect } from "vitest";
export const noop = () => {};
/** Assert `text` contains every item in `yes` and none in `no` (strings or RegExps). */
export function has(text: string, yes: (string | RegExp)[], no: (string | RegExp)[] = []): void {
  for (const item of yes) {
    if (typeof item === "string") expect(text).toContain(item);
    else expect(text).toMatch(item);
  }
  for (const item of no) {
    if (typeof item === "string") expect(text).not.toContain(item);
    else expect(text).not.toMatch(item);
  }
}
export const remount = (node: ReactElement) => { cleanup(); return render(node); };
export const btn = (name: string | RegExp) => screen.getByRole("button", { name });
export const findBtn = (name: string | RegExp) => screen.findByRole("button", { name });
export const qBtn = (name: string | RegExp) => screen.queryByRole("button", { name });
export const clickBtn = (name: string | RegExp) => fireEvent.click(btn(name));
export const actClickBtn = (name: string | RegExp) => act(async () => { clickBtn(name); });
export const actClick = (el: Element) => act(async () => { fireEvent.click(el); });
