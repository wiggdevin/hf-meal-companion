import { act, fireEvent, screen } from "@testing-library/react";
import { expect } from "vitest";
type Name = string | RegExp;
export const btn = (name: Name) => screen.getByRole("button", { name });
export const findBtn = (name: Name) => screen.findByRole("button", { name });
export const noBtn = (name: Name) => expect(screen.queryByRole("button", { name })).toBeNull();
export const tap = (name: Name) => fireEvent.click(btn(name));
export const findTap = async (name: Name) => fireEvent.click(await findBtn(name));
export const actTap = (name: Name) => act(async () => { tap(name); });
export const txt = (value: Name) => expect(screen.getByText(value)).toBeTruthy();
export const findTxt = async (value: Name) => expect(await screen.findByText(value)).toBeTruthy();
export const noTxt = (value: Name) => expect(screen.queryByText(value)).toBeNull();
export const resetFns = (...fns: Array<{ mockReset: () => unknown }>) => fns.forEach((f) => f.mockReset());
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
