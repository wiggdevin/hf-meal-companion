import type { MouseEvent, ReactNode } from "react";
import { vi } from "vitest";

export const mockNav = { path: "/", push: vi.fn(), replace: vi.fn() };
export const linkNav = { askedInPage: null as boolean | null };
export const resetNavMocks = () => {
  mockNav.path = "/"; mockNav.push.mockClear(); mockNav.replace.mockClear(); linkNav.askedInPage = null;
};
export const mockNavigation = () => ({
  useSearchParams: () => new URLSearchParams(), usePathname: () => mockNav.path, useRouter: () => ({ push: mockNav.push, replace: mockNav.replace }),
});
export function MockLink({ children, href, onClick, onNavigate, ...rest }: {
  children: ReactNode; href: string;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  onNavigate?: (event: { preventDefault: () => void }) => void;
} & Record<string, unknown>) {
  const { prefetch: _p, ...dom } = rest;
  return (
    <a href={href} {...dom} onClick={(event) => {
      onClick?.(event);
      event.preventDefault();
      if (typeof onNavigate !== "function") return;
      linkNav.askedInPage = false;
      onNavigate({ preventDefault: () => { linkNav.askedInPage = true; } });
    }}>{children}</a>
  );
}
export const mockSpeechApi = () => ({
  micAvailable: () => true, startListening: () => ({ stop: vi.fn(), abort: vi.fn() }),
});
