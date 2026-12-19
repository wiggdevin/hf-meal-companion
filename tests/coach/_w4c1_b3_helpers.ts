import { fireEvent, screen } from "@testing-library/react";
import { expect } from "vitest";
import type { ProposeResponse } from "@/lib/capture/types";
import type { LogDraftBlockV1 } from "@/lib/coach/ui-blocks";

export const noop = () => {};
export const btn = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
export const click = (name: string | RegExp) => fireEvent.click(btn(name));
export const hasText = (text: string | RegExp) => expect(screen.getByText(text)).toBeTruthy();
export const noText = (text: string | RegExp) => expect(screen.queryByText(text)).toBeNull();
export const hasRole = (role: string, name?: string | RegExp) =>
  expect(screen.getByRole(role, name ? { name } : {})).toBeTruthy();
export const noRole = (role: string, name?: string | RegExp) =>
  expect(screen.queryByRole(role, name ? { name } : {})).toBeNull();
export const minTap = (el: HTMLElement) => {
  const s = getComputedStyle(el);
  expect(Number.parseFloat(s.minHeight)).toBeGreaterThanOrEqual(44);
  expect(Number.parseFloat(s.minWidth)).toBeGreaterThanOrEqual(44);
};
export const checkHtml = (html: string, yes: string[], no: string[] = []) => {
  for (const s of yes) expect(html).toContain(s);
  for (const s of no) expect(html).not.toContain(s);
};
export const draftBlock = (id: string, draft: ProposeResponse, extra: Partial<LogDraftBlockV1> = {}): LogDraftBlockV1 => ({
  kind: "log_draft", v: 1, id, source: "capture", method: "photo", localDate: "2026-09-19", draft,
  policy: { blocked: false }, status: "pending", ...extra,
} as LogDraftBlockV1);
