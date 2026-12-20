import { fireEvent, screen } from "@testing-library/react";
import { expect } from "vitest";

export const role = (r: string, name?: string | RegExp) => screen.getByRole(r, name ? { name } : undefined);
export const qrole = (r: string, name?: string | RegExp) => screen.queryByRole(r, name ? { name } : undefined);
export const btn = (name: string | RegExp) => role("button", name);
export const qbtn = (name: string | RegExp) => qrole("button", name);
export const tap = (name: string | RegExp, n = 1) => { for (let i = 0; i < n; i++) fireEvent.click(btn(name)); };
export const typeIn = (el: Element, value: string) => fireEvent.change(el, { target: { value } });
export const pressKey = (el: Element, key: string) => fireEvent.keyDown(el, { key });
export const attr = (el: Element | null, name: string) => el?.getAttribute(name) ?? null;
export const qs = (sel: string, root: ParentNode = document) => root.querySelector(sel) as HTMLElement | null;
export const qsa = (sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll(sel)) as HTMLElement[];
export const hasAll = (text: string, parts: readonly string[]) => parts.forEach((p) => expect(text).toContain(p));
export const lacksAll = (text: string, parts: readonly string[]) => parts.forEach((p) => expect(text).not.toContain(p));
