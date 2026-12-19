import type { ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { fireEvent, render, screen } from "@testing-library/react";

export const reduced = (node: ReactNode) => <MotionConfig reducedMotion="always">{node}</MotionConfig>;
export const renderReduced = (node: ReactNode) => render(reduced(node));
export const role = (r: string, name?: string | RegExp) => screen.getByRole(r, name ? { name } : undefined);
export const qRole = (r: string, name?: string | RegExp) => screen.queryByRole(r, name ? { name } : undefined);
export const btn = (name: string | RegExp) => role("button", name) as HTMLButtonElement;
export const clickBtn = (name: string | RegExp) => fireEvent.click(btn(name));
export const attr = (el: Element | null | undefined, name: string) => el?.getAttribute(name) ?? null;
export const deferred = <T = void>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  return { promise: new Promise<T>((res, rej) => { resolve = res; reject = rej; }), resolve, reject };
};
export const flush = async (n = 2) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
