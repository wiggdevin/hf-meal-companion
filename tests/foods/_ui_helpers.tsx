import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { vi } from "vitest";

export const draw = (ui: ReactElement) => { cleanup(); return render(ui); };
export const btn = (name: string | RegExp) => screen.getByRole("button", { name });
export const findBtn = (name: string | RegExp) => screen.findByRole("button", { name });
export const clickBtn = (name: string | RegExp) => fireEvent.click(btn(name));
export const searchBox = () => screen.getByRole<HTMLInputElement>("searchbox", { name: "Search foods" });
export const typeIn = (el: Element, value: string) => fireEvent.change(el, { target: { value } });
export const typeSearch = (value: string) => typeIn(searchBox(), value);
export function mockOnline(initial: boolean) {
  let onLine = initial;
  vi.spyOn(window.navigator, "onLine", "get").mockImplementation(() => onLine);
  return (next: boolean) => { onLine = next; act(() => { window.dispatchEvent(new Event("online")); }); };
}
